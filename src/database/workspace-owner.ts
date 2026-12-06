import { Entity, PrimaryColumn } from 'typeorm';

// La identidad que posee documentos puede sobrevivir a sus credenciales de acceso.
@Entity('workspace_owners')
export class WorkspaceOwner {
  @PrimaryColumn('text')
  _id: string;
}
