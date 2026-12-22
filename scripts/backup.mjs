import { resolve } from 'node:path';
import { createBackup, restoreBackup, verifyBackup } from '../src/backup.mjs';

const [command = 'create', first, second] = process.argv.slice(2);
if (command === 'create') {
  const backup = await createBackup(resolve(first || process.env.DATA_DIRECTORY || 'data'),resolve(second || process.env.BACKUP_DIRECTORY || 'backups'));
  console.log(JSON.stringify({ backup, verified: await verifyBackup(backup) },null,2));
} else if (command === 'verify') {
  if (!first) throw new Error('Informe o diretório do backup');
  console.log(JSON.stringify(await verifyBackup(resolve(first)),null,2));
} else if (command === 'restore') {
  if (!first || !second) throw new Error('Informe o backup e um destino novo');
  console.log(JSON.stringify({ restoredTo: await restoreBackup(resolve(first),resolve(second)) },null,2));
} else throw new Error('Use create, verify ou restore');
