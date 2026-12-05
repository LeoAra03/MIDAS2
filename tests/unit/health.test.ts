import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectFlashModel } from '../../server/health';

test('selectFlashModel prefiere modelos de texto estables recientes sobre preview y excluye tts/imagen/embedding', () => {
  const names = [
    'models/gemini-2.0-flash-exp',
    'models/gemini-embedding-001',
    'models/gemini-2.5-flash-preview-tts',
    'models/imagen-3.0-generate-002',
    'models/gemini-2.5-flash',
    'models/gemini-2.5-flash-lite',
    'models/gemini-9.9-flash-preview',
  ];
  assert.equal(selectFlashModel(names), 'gemini-2.5-flash');
  assert.equal(selectFlashModel(['models/gemini-9.9-flash-preview', 'models/gemini-2.0-flash-lite-preview']), 'gemini-9.9-flash-preview');
  assert.equal(selectFlashModel(['models/gemini-embedding-001', 'models/imagen-4']), null);
});
