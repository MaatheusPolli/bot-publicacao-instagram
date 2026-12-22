import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHealth } from '../src/health.mjs';

test('saúde detecta agendador parado', () => {
  const now = Date.parse('2027-01-01T12:00:00.000Z');
  assert.equal(evaluateHealth({now,lastTickAt:now-60_000}).ok,true);
  assert.equal(evaluateHealth({now,lastTickAt:now-11*60_000}).ok,false);
});

test('saúde detecta backup diário atrasado após período inicial', () => {
  const now = Date.parse('2027-01-03T12:00:00.000Z');
  assert.equal(evaluateHealth({now,lastTickAt:now,backupConfigured:true,startedAt:now-1000,lastBackupAt:null}).ok,true);
  assert.equal(evaluateHealth({now,lastTickAt:now,backupConfigured:true,startedAt:now-11*60_000,lastBackupAt:null}).ok,false);
  assert.equal(evaluateHealth({now,lastTickAt:now,backupConfigured:true,startedAt:now-2*86400000,lastBackupAt:now-27*3600000}).ok,false);
});
