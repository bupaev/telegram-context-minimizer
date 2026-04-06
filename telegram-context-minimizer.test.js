const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { 
  normalizeText,
  generateInitials, 
  buildMappings, 
  processMessages, 
  estimateTokens,
  optimize,
  LEVELS
} = require('./telegram-context-minimizer.js');

test('normalizeText handles Telegram array and string formats', (t) => {
  assert.strictEqual(normalizeText('simple string'), 'simple string');
  assert.strictEqual(normalizeText([
    'part 1 ',
    { type: 'bold', text: 'part 2' },
    ' final'
  ]), 'part 1 part 2 final');
  assert.strictEqual(normalizeText(null), '');
});

test('generateInitials provides correct abbreviations', (t) => {
  assert.strictEqual(generateInitials('Alice'), 'A');
  assert.strictEqual(generateInitials('Bob Smith'), 'BS');
  assert.strictEqual(generateInitials('Charlie Day'), 'CD');
  assert.strictEqual(generateInitials('Marta'), 'M');
});

test('buildMappings handles collisions and handle inference', (t) => {
  const messages = [
    { from: 'Alice', text: 'hi @marta' },
    { from: 'Marta', text: 'hello @alice' }
  ];
  
  const mappings = buildMappings(messages);
  
  // Unique initials for Alice and Marta
  assert.notStrictEqual(mappings.users['Alice'], mappings.users['Marta']);
  // Handle inference for Marta matches her initials
  assert.strictEqual(mappings.handles['@marta'], mappings.users['Marta']);
});

test('processMessages handles levels correctly', (t) => {
  const messages = [
    { type: 'message', from: 'Alice', text: 'Hello', reactions: [{ emoji: '❤️', count: 1 }] },
    { type: 'message', from: 'Alice', text: 'World' }
  ];
  
  const mappings = buildMappings(messages);
  
  // HIGH level: Merged, Initials, No metadata
  const highConfig = LEVELS.high;
  const highResult = processMessages(messages, mappings, highConfig);
  assert.strictEqual(highResult.length, 1);
  assert.strictEqual(highResult[0].u, 'A');
  assert.strictEqual(highResult[0].m, 'Hello World');
  
  // LOW level: Not merged, Full Names, Keep metadata
  const lowConfig = LEVELS.low;
  const lowResult = processMessages(messages, mappings, lowConfig);
  assert.strictEqual(lowResult.length, 2);
  assert.strictEqual(lowResult[0].u, 'Alice');
  assert.match(lowResult[0].m, /\[Reactions: ❤️\(1\)\]/);
});

test('estimateTokens provides reasonable estimates', (t) => {
  const engText = "Hello world"; 
  const rusText = "Привет мир"; 
  
  const engTokens = estimateTokens(engText);
  const rusTokens = estimateTokens(rusText);
  
  assert.ok(engTokens < engText.length);
  assert.ok(rusTokens >= rusText.length * 0.7);
});

test('optimize splits output into token-limited chunks', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcm-'));
  const inputPath = path.join(tmpDir, 'input.json');
  const data = {
    messages: [
      { type: 'message', from: 'Alice', text: 'Alpha beta gamma delta epsilon' },
      { type: 'message', from: 'Bob Smith', text: 'Zeta eta theta iota kappa' },
      { type: 'message', from: 'Charlie Day', text: 'Lambda mu nu xi omicron' }
    ]
  };

  fs.writeFileSync(inputPath, JSON.stringify(data, null, 2));

  const stats = optimize(inputPath, {
    level: 'low',
    chunkTokens: 35
  });

  assert.ok(stats.chunkCount > 1);
  assert.strictEqual(stats.outPaths.length, stats.chunkCount);
  assert.ok(stats.outPaths.every(outPath => outPath.includes('_part')));

  for (const outPath of stats.outPaths) {
    const chunkText = fs.readFileSync(outPath, 'utf8');
    assert.ok(estimateTokens(chunkText) <= 35);
  }
});
