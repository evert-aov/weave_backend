"""Container-only compiler. No host mounts, shell commands or network access."""
import base64
import gzip
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import time

SOURCE_LIMIT = 1_200_000
BUNDLE_LIMIT = 14 * 1024 * 1024
MAX_BUNDLE_FILES = 32
MAX_ASSETS_DECODED_BYTES = 12 * 1024 * 1024
LOG_LIMIT = 16_000
_SAFE_REL_PATH_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_./-]*$")
LUA_PACKAGES = {"luacode", "luatexbase", "luatexja", "luatexja-fontspec", "luabidi", "luaotfload"}
FONT_CACHE_SEED = Path("/opt/latex-font-cache")
UNICODE_PACKAGES = {"fontspec", "unicode-math", "polyglossia", "xltxtra", "xunicode"}


def select_engine(source):
    # Consume escaped characters first so \% survives, while comments after \\ are removed.
    active = re.sub(r"\\[^\n]|%[^\n]*", lambda match: "" if match[0].startswith("%") else match[0], source)
    active = re.sub(r"\\begin\{(verbatim\*?|lstlisting)\}.*?\\end\{\1\}", "", active, flags=re.S)
    loads = re.findall(r"\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\]\s*)?\{([^}]+)\}", active)
    packages = {name.strip() for _, names in loads for name in names.split(",")}
    babel_options = [options for options, names in loads if "babel" in {name.strip() for name in names.split(",")}]
    babel_options += re.findall(r"\\PassOptionsToPackage\s*\{([^}]+)\}\s*\{\s*babel\s*\}", active)
    babel_options += re.findall(r"\\documentclass\s*\[([^\]]*)\]", active)
    if (LUA_PACKAGES.intersection(packages)
            or re.search(r"\\(?:directlua|latelua|luaexec)\b", active)
            or any(re.search(r"(?:^|,)\s*bidi\s*=\s*\{?\s*basic(?:-r)?\s*\}?\s*(?:,|$)", options) for options in babel_options)):
        return "lualatex"
    if UNICODE_PACKAGES.intersection(packages):
        return "xelatex"
    if re.search(r"\\(?:setmainfont|setsansfont|setmonofont|newfontfamily|newfontface|babelfont|fontspec|defaultfontfeatures)\b", active):
        return "xelatex"
    return "pdflatex"


def needs_unicode_engine(log):
    # Some classes load fontspec indirectly, so inspecting the source alone is insufficient.
    message = " ".join(log.lower().split())
    return ("fontspec" in message and "requires either xetex or" in message) or (
        "unicode-math" in message and "cannot be run with pdflatex" in message
    )


def needs_lua_engine(log):
    message = " ".join(log.lower().replace("(babel)", "").split())
    return ("babel" in message and "bidi method" in message and "available only in luatex" in message)



def compilation_hint(log):
    message = " ".join(log.split())
    if re.search(r"Command\s+\\spanishdate\s+already defined", message):
        return ("[Weave] Babel está redefiniendo español. Revisa si el idioma ya se importó "
                "con provide=* o con otra llamada a \\babelprovide[import]{spanish}. "
                "Importa español una sola vez; si solo cambias onchar en un idioma ya "
                "importado, usa \\babelprovide[onchar=ids fonts]{spanish} sin import. "
                "El compilador no modificó tu documento.\n")
    if re.search(r"File `(?:siunitx|circuitikz|pgfplots|steinmetz|physics)\.sty' not found", message):
        return ("[Weave] La imagen local del compilador LaTeX está desactualizada y no incluye "
                "los paquetes científicos/de circuitos recientes. Reconstruye la imagen desde "
                "backend/ con: docker build -t weave-latex:1 ./latex-compiler\n")
    if re.search(r'Package fontspec Error:\s*The font "[^"]+" cannot be found', message):
        return ("[Weave] La fuente solicitada no está instalada en el contenedor LaTeX. "
                "Usa fuentes incluidas (Latin Modern, TeX Gyre, Liberation, DejaVu o Noto) "
                "o reconstruye la imagen desde backend/ con: docker build -t weave-latex:1 ./latex-compiler\n")
    return ""

def prepare_lua_cache():
    # Copy a trusted seed into this disposable container's writable /work tmpfs.
    # Each request has its own cache; the image remains read-only.
    target = Path(".tex-cache")
    if not target.exists():
        if FONT_CACHE_SEED.is_dir():
            shutil.copytree(FONT_CACHE_SEED, target)
        else:
            target.mkdir(mode=0o700)



def engine_arguments(engine, enable_synctex=False):
    # LuaHBTeX does not support the Web2C first-line switch used by pdfTeX/XeTeX.
    args = [engine, "-no-shell-escape"]
    if engine == "lualatex":
        args.append("-fmt=lualatex")
    else:
        args.append("-no-parse-first-line")
    if enable_synctex:
        args.append("-synctex=1")
    return args + ["-interaction=nonstopmode", "-halt-on-error", "-file-line-error", "main.tex"]


def validate_bundle_path(raw_path):
    if not isinstance(raw_path, str):
        raise ValueError("Invalid file path")
    rel = raw_path.strip().replace("\\", "/")
    if (
        not rel
        or rel.startswith("/")
        or ".." in rel.split("/")
        or rel == "main.tex"
        or len(rel) > 160
        or not _SAFE_REL_PATH_RE.match(rel)
    ):
        raise ValueError(f"Unsafe bundle path: {rel}")
    return PurePosixPath(rel)


def extract_synctex(synctex_path=Path("main.synctex.gz")):
    """Extrae un mapa compacto línea<->página de main.tex desde SyncTeX."""
    if not synctex_path.exists():
        return None
    try:
        raw = gzip.decompress(synctex_path.read_bytes()).decode("utf-8", errors="replace")
    except OSError:
        return None

    main_ids = set()
    for match in re.finditer(r"^Input:(\d+):(.+)$", raw, flags=re.M):
        input_id, file_path = match.group(1), match.group(2).strip()
        if file_path.endswith("main.tex") or Path(file_path).name == "main.tex":
            main_ids.add(input_id)
    if not main_ids:
        main_ids.add("1")

    line_to_page = {}
    page_to_line = {}
    current_page = 0

    for line in raw.splitlines():
        if line.startswith("{"):
            try:
                current_page = int(line[1:])
            except ValueError:
                pass
            continue
        if current_page <= 0 or not line:
            continue
        if line[0] in ("h", "v", "x", "k", "g", "$", "["):
            m = re.match(r"^[hvxkg$\[](\d+),(\d+):", line)
            if not m:
                continue
            inp_id, ln = m.group(1), int(m.group(2))
            if inp_id in main_ids and ln > 0:
                if len(line_to_page) < 2000:
                    line_to_page.setdefault(str(ln), current_page)
                page_to_line.setdefault(str(current_page), ln)

    if not line_to_page and not page_to_line:
        return None
    return {"lineToPage": line_to_page, "pageToLine": page_to_line}


def run_bibliography(deadline):
    """Ejecuta biber o bibtex si el proyecto generó referencias pendientes."""
    remaining = deadline - time.monotonic()
    if remaining <= 2:
        return None
    tool = None
    if Path("main.bcf").exists() and shutil.which("biber"):
        tool = "biber"
    elif Path("main.aux").exists():
        aux_text = Path("main.aux").read_text(encoding="utf-8", errors="ignore")
        if ("\\bibdata" in aux_text or "\\citation" in aux_text) and shutil.which("bibtex"):
            tool = "bibtex"
    if not tool:
        return None

    res = subprocess.run(
        [tool, "main"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=min(10, remaining),
        check=False,
    )
    return tool if res.returncode == 0 else None


def run_pass(engine, deadline, enable_synctex=False):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise subprocess.TimeoutExpired(engine, 20)
    with Path("console.log").open("wb") as output:
        result = subprocess.run(
            engine_arguments(engine, enable_synctex=enable_synctex),
            stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
            timeout=min(10, remaining), check=False,
        )
    with Path("console.log").open("rb") as output:
        output.seek(max(0, Path("console.log").stat().st_size - LOG_LIMIT))
        log = output.read().decode("utf-8", errors="replace")
    return result.returncode, log


def parse_input_payload(raw_bytes):
    if raw_bytes.lstrip().startswith(b'{"__weave_bundle"'):
        data = json.loads(raw_bytes.decode("utf-8"))
        source_text = data.get("source")
        if not isinstance(source_text, str):
            raise ValueError("Missing source")
        source_bytes = source_text.encode("utf-8")
        if len(source_bytes) > SOURCE_LIMIT:
            raise ValueError("Source too large")
        files = data.get("files") or []
        if not isinstance(files, list) or len(files) > MAX_BUNDLE_FILES:
            raise ValueError("Too many auxiliary files")
        total_asset_bytes = 0
        written = []
        for item in files:
            rel = validate_bundle_path(item.get("path"))
            encoding = item.get("encoding", "utf8")
            content = item.get("content", "")
            if not isinstance(content, str):
                raise ValueError("Invalid auxiliary content")
            decoded = (
                base64.b64decode(content, validate=True)
                if encoding == "base64"
                else content.encode("utf-8")
            )
            total_asset_bytes += len(decoded)
            if total_asset_bytes > MAX_ASSETS_DECODED_BYTES:
                raise ValueError("Auxiliary bundle too large")
            written.append((rel, decoded))
        for rel, decoded in written:
            dest = Path("/work") / rel if Path("/work").exists() else Path(".") / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(decoded)
        return source_bytes, bool(data.get("synctex", False))

    if len(raw_bytes) > SOURCE_LIMIT:
        raise ValueError("Source too large")
    return raw_bytes, False


def compile_source(raw_payload):
    try:
        source, enable_synctex = parse_input_payload(raw_payload)
    except Exception as exc:
        return {"success": False, "log": f"Entrada inválida: {exc}"}

    Path("main.tex").write_bytes(source)
    engine = select_engine(source.decode("utf-8", errors="replace"))
    deadline = time.monotonic() + 20  # Includes a possible engine fallback; Docker allows 25s.
    log = ""
    transitions = []
    bib_tool = None
    lua_cache_ready = False

    def report(message):
        transition = f" (seleccionado tras detectar {'; '.join(transitions)})" if transitions else ""
        bib_note = f" Bibliografía: {bib_tool}." if bib_tool else ""
        header = f"[Weave] Motor: {engine}{transition}.{bib_note}\n" + compilation_hint(message)
        return header + message.encode("utf-8")[-(LOG_LIMIT - len(header.encode('utf-8'))):].decode("utf-8", errors="ignore")

    try:
        passes = 0
        target_passes = 2
        ran_bib = False
        while passes < target_passes:  # Resolve labels, bibliography, references and table of contents.
            if engine == "lualatex" and not lua_cache_ready:
                prepare_lua_cache()
                lua_cache_ready = True
            code, log = run_pass(engine, deadline, enable_synctex=enable_synctex)
            if code:
                next_engine = None
                if engine != "lualatex" and needs_lua_engine(log):
                    next_engine = "lualatex"
                    transitions.append("Babel que requiere LuaTeX")
                elif engine == "pdflatex" and needs_unicode_engine(log):
                    next_engine = "xelatex"
                    transitions.append("fontspec/unicode-math")
                if next_engine:
                    engine = next_engine
                    passes = 0
                    for name in ("main.aux", "main.toc", "main.out", "main.lof", "main.lot", "main.pdf", "main.bcf", "main.bbl", "main.synctex.gz"):
                        Path(name).unlink(missing_ok=True)
                    continue
                return {"success": False, "log": report(log)}
            passes += 1
            if passes == 1 and not ran_bib:
                ran_bib = True
                bib_tool = run_bibliography(deadline)
                if bib_tool:
                    target_passes = 3
    except subprocess.TimeoutExpired:
        return {"success": False, "log": report("La compilación superó el tiempo permitido.\n" + log)}
    except FileNotFoundError:
        return {"success": False, "log": report(f"El motor {engine} no está instalado. Reconstruye la imagen weave-latex:1 con el Dockerfile actualizado.")}

    pdf = Path("main.pdf")
    if not pdf.exists() or pdf.stat().st_size > 16 * 1024 * 1024:
        return {"success": False, "log": report("No se generó un PDF o supera 16 MiB.\n" + log)}
    output = {"success": True, "pdf": base64.b64encode(pdf.read_bytes()).decode("ascii"), "log": report(log)}
    if enable_synctex:
        synctex = extract_synctex()
        if synctex:
            output["synctex"] = synctex
    return output


def compile_document():
    return compile_source(sys.stdin.buffer.read(BUNDLE_LIMIT + 1))


def main():
    try:
        result = compile_document()
    except Exception:
        result = {"success": False, "log": "No se pudo compilar el documento."}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
