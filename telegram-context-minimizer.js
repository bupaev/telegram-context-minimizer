const fs = require('fs');

const DEFAULT_CHUNK_TOKENS = 200000;

/**
 * CONFIGURATION & LEVELS
 */
const LEVELS = {
  low: {
    useInitials: false,
    stripBoilerplate: false,
    mergeMessages: false,
    minifyJson: false,
    replaceInternalLineBreaks: false,
    outputFormat: 'json'
  },
  medium: {
    useInitials: true,
    stripBoilerplate: false,
    mergeMessages: true,
    minifyJson: true,
    replaceInternalLineBreaks: true,
    outputFormat: 'text'
  },
  high: {
    useInitials: true,
    stripBoilerplate: true,
    mergeMessages: true,
    minifyJson: true,
    replaceInternalLineBreaks: true,
    outputFormat: 'text'
  }
};

/**
 * PARSING LOGIC (Telegram Specific)
 */
function normalizeText(textData) {
  if (Array.isArray(textData)) {
    return textData.map(item => {
      if (typeof item === 'string') return item;
      if (typeof item === 'object' && item.text) return item.text;
      return '';
    }).join('');
  }
  return textData || '';
}

function summarizeTags(msg) {
  const parts = [];
  
  // Forward info
  if (msg.forwarded_from) {
    parts.push(`[Forwarded from ${msg.forwarded_from}]`);
  }

  // Reply info
  if (msg.reply_to_message_id) {
    parts.push(`[Reply to ${msg.reply_to_message_id}]`);
  }

  // Media info
  if (msg.photo) parts.push('[Media: Photo]');
  else if (msg.video_message) parts.push('[Media: Video Message]');
  else if (msg.voice_message) parts.push('[Media: Voice Message]');
  else if (msg.file) parts.push('[Media: File]');

  // Reactions
  if (msg.reactions && Array.isArray(msg.reactions)) {
    const reactionSummary = msg.reactions
      .map(r => {
        const emoji = r.emoji || (r.document_id ? 'Sticker' : 'Unknown');
        const count = r.count;
        let authors = '';
        if (r.recent && Array.isArray(r.recent)) {
          const names = r.recent.map(u => u.from).filter(n => n).join(', ');
          if (names) authors = ': ' + names;
        }
        return `${emoji}(${count}${authors})`;
      })
      .join(', ');
    if (reactionSummary) parts.push(`[Reactions: ${reactionSummary}]`);
  }

  return parts.join(' ');
}

/**
 * MAPPING LOGIC (Dynamic Names & Handles)
 */
function generateInitials(name) {
  const parts = name.trim().split(/[\s-]+/);
  if (parts.length === 1) return parts[0].substring(0, 1).toUpperCase();
  return parts.map(p => p[0].toUpperCase()).join('');
}

function buildMappings(messages) {
  const rawNames = messages.map(m => m.from || m.actor || 'System');
  const uniqueNames = [...new Set(rawNames.filter(Boolean))];
  const userMap = {};
  const initialsMap = {}; 
  const textReplacements = [];

  const sortedNames = [...uniqueNames].sort((a, b) => b.length - a.length);

  for (const name of sortedNames) {
    let initials = generateInitials(name);
    if (initialsMap[initials] && initialsMap[initials] !== name) {
      let i = 2;
      let base = name.substring(0, 1).toUpperCase();
      while (initialsMap[initials] && i <= name.length) {
        initials = base + name.substring(i - 1, i).toLowerCase();
        i++;
      }
      if (initialsMap[initials]) {
        let n = 1;
        while (initialsMap[initials + n]) n++;
        initials = initials + n;
      }
    }
    userMap[name] = initials;
    initialsMap[initials] = name;
  }

  for (const name of sortedNames) {
    const initials = userMap[name];
    textReplacements.push([name, initials]);
    const parts = name.split(' ');
    if (parts.length > 1) {
      const firstName = parts[0];
      if (!uniqueNames.includes(firstName)) textReplacements.push([firstName, initials]);
    }
  }

  const handleMap = {};
  const allMentions = new Set();
  messages.forEach(m => {
    const text = normalizeText(m.text);
    const matches = text.match(/@[a-zA-Z0-9_]+/g);
    if (matches) matches.forEach(h => allMentions.add(h));
  });

  allMentions.forEach(handle => {
    const handleClean = handle.substring(1).toLowerCase();
    for (const name of uniqueNames) {
      const nameClean = name.toLowerCase().replace(/\s+/g, '');
      const firstClean = name.split(' ')[0].toLowerCase();
      if (handleClean.includes(nameClean) || (firstClean.length > 3 && handleClean.includes(firstClean))) {
        handleMap[handle] = userMap[name];
        break;
      }
    }
  });

  return { users: userMap, handles: handleMap, text_replacements: textReplacements };
}

/**
 * OPTIMIZATION ENGINE
 */
function processMessages(messages, mappings, config) {
  const result = [];
  let lastUser = null;
  let lastMsg = null;

  for (const rawMsg of messages) {
    if (rawMsg.type !== 'message') continue;
    
    const sender = rawMsg.from || rawMsg.actor || 'System';
    const initials = config.useInitials ? (mappings.users[sender] || sender) : sender;
    
    let text = normalizeText(rawMsg.text);
    const tags = summarizeTags(rawMsg);
    
    // Level logic for tags
    if (tags && !config.stripBoilerplate) {
      text = (tags + ' ' + text).trim();
    }

    // Name & Handle replacement
    if (config.useInitials) {
      for (const [handle, short] of Object.entries(mappings.handles)) {
        const regex = new RegExp(handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        text = text.replace(regex, short.startsWith('@') ? short : '@' + short);
      }
      for (const [full, short] of mappings.text_replacements) {
        const regex = new RegExp(`(^|[^a-zA-Zа-яА-Я0-9])${full}([^a-zA-Zа-яА-Я0-9]|$)`, 'gi');
        text = text.replace(regex, `$1${short}$2`);
      }
    }

    if (config.replaceInternalLineBreaks) {
      text = text.replace(/[\r\n]+/g, ' ');
    }

    text = text.trim();
    if (!text) continue;

    if (config.mergeMessages && lastUser === initials) {
      const separator = config.replaceInternalLineBreaks ? ' ' : '\n';
      lastMsg.m += separator + text;
    } else {
      lastUser = initials;
      lastMsg = { u: initials, m: text };
      result.push(lastMsg);
    }
  }
  return result;
}

/**
 * TOKEN ESTIMATION
 */
function estimateTokens(text) {
  if (!text) return 0;
  let tokens = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x0400 && code <= 0x04FF) tokens += 0.85;
    else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) tokens += 0.25;
    else tokens += 0.5;
  }
  return Math.round(tokens);
}

function renderOutput(result, mappings, config, level) {
  if (config.outputFormat === 'json') {
    return config.minifyJson ? JSON.stringify(result) : JSON.stringify(result, null, 2);
  }

  let header = '--- CHAT OPTIMIZATION METADATA ---\n';
  header += `LEVEL: ${level.toUpperCase()}\n`;
  if (config.useInitials) {
    header += 'MAPPINGS:\n';
    for (const [name, init] of Object.entries(mappings.users)) header += `${name} -> [${init}]\n`;
  }
  header += '-----------------------------------\n\n';
  return header + result.map(msg => `[${msg.u}] ${msg.m}`).join('\n');
}

function splitIntoChunks(result, mappings, config, level, chunkTokens) {
  if (!Number.isFinite(chunkTokens) || chunkTokens <= 0 || result.length === 0) {
    return [result];
  }

  const chunks = [];
  let currentChunk = [];

  for (const entry of result) {
    if (currentChunk.length === 0) {
      currentChunk.push(entry);
      continue;
    }

    const candidateChunk = [...currentChunk, entry];
    const candidateOutput = renderOutput(candidateChunk, mappings, config, level);

    if (estimateTokens(candidateOutput) <= chunkTokens) {
      currentChunk = candidateChunk;
    } else {
      chunks.push(currentChunk);
      currentChunk = [entry];
    }
  }

  if (currentChunk.length > 0) chunks.push(currentChunk);
  return chunks;
}

function buildOutputPath(inputPath, level, ext, chunkIndex, chunkCount) {
  const basePath = inputPath.replace(/\.[^/.]+$/, "") + `_minimized_${level}`;
  if (chunkCount <= 1) return `${basePath}${ext}`;

  const width = String(chunkCount).length;
  const part = String(chunkIndex + 1).padStart(width, '0');
  return `${basePath}_part${part}${ext}`;
}

/**
 * CORE OPTIMIZATION FUNCTION
 */
function optimize(inputPath, options = {}) {
  const level = options.level || 'high';
  const config = { ...LEVELS[level] };
  const chunkTokens = options.chunkTokens ?? DEFAULT_CHUNK_TOKENS;
  if (options.format) config.outputFormat = options.format;

  if (!fs.existsSync(inputPath)) {
    throw new Error(`File not found: ${inputPath}`);
  }

  const rawData = fs.readFileSync(inputPath, 'utf8');
  const data = JSON.parse(rawData);
  const messages = Array.isArray(data) ? data : (data.messages || []);

  const mappings = buildMappings(messages);
  const result = processMessages(messages, mappings, config);
  const ext = config.outputFormat === 'json' ? '.json' : '.txt';
  const chunks = splitIntoChunks(result, mappings, config, level, chunkTokens);
  const outputTexts = chunks.map(chunk => renderOutput(chunk, mappings, config, level));
  const outPaths = outputTexts.map((outputText, index) => {
    const outPath = buildOutputPath(inputPath, level, ext, index, outputTexts.length);
    fs.writeFileSync(outPath, outputText);
    return outPath;
  });
  const chunkTokenCounts = outputTexts.map(text => estimateTokens(text));
  const chunkByteCounts = outputTexts.map(text => Buffer.byteLength(text, 'utf8'));

  return {
    outPath: outPaths[0],
    outPaths,
    outputText: outputTexts.length === 1 ? outputTexts[0] : null,
    outputTexts,
    initialTokens: estimateTokens(rawData),
    finalTokens: chunkTokenCounts.reduce((sum, count) => sum + count, 0),
    maxChunkTokens: chunkTokenCounts.length ? Math.max(...chunkTokenCounts) : 0,
    oversizedChunkCount: chunkTokenCounts.filter(count => count > chunkTokens).length,
    chunkTokenLimit: chunkTokens,
    chunkCount: outPaths.length,
    initialBytes: Buffer.byteLength(rawData, 'utf8'),
    finalBytes: chunkByteCounts.reduce((sum, count) => sum + count, 0)
  };
}

/**
 * CLI ENTRY POINT
 */
function run() {
  try {
    const args = process.argv.slice(2);
    const options = {
      input: null,
      level: 'high',
      format: null,
      chunkTokens: DEFAULT_CHUNK_TOKENS
    };

    args.forEach(arg => {
      if (arg.startsWith('--level=')) options.level = arg.split('=')[1];
      else if (arg.startsWith('--format=')) options.format = arg.split('=')[1];
      else if (arg.startsWith('--chunk-tokens=')) options.chunkTokens = Number(arg.split('=')[1]);
      else if (arg.startsWith('--')) throw new Error(`Unsupported option: ${arg}`);
      else if (!options.input) options.input = arg;
      else throw new Error(`Unexpected argument: ${arg}`);
    });

    if (!options.input) {
      console.error("Usage: node telegram-context-minimizer.js <input.json> [--level=low|medium|high] [--format=text|json] [--chunk-tokens=200000]");
      process.exit(1);
    }

    if (!Number.isFinite(options.chunkTokens) || options.chunkTokens <= 0) {
      throw new Error('--chunk-tokens must be a positive number');
    }

    const stats = optimize(options.input, options);
    console.log(`Optimization Level: ${options.level.toUpperCase()}`);
    if (stats.chunkCount === 1) {
      console.log(`Saved to ${stats.outPath}`);
    } else {
      console.log(`Saved ${stats.chunkCount} chunks:`);
      stats.outPaths.forEach(outPath => console.log(`- ${outPath}`));
    }
    console.log('--- STATISTICS ---');
    console.log(`Tokens: ${stats.initialTokens.toLocaleString()} -> ${stats.finalTokens.toLocaleString()} (${((1 - stats.finalTokens / stats.initialTokens) * 100).toFixed(1)}% reduction)`);
    console.log(`Chunk Limit: ${stats.chunkTokenLimit.toLocaleString()} tokens`);
    console.log(`Largest Chunk: ${stats.maxChunkTokens.toLocaleString()} tokens`);
    if (stats.oversizedChunkCount > 0) {
      console.log(`Note: ${stats.oversizedChunkCount} chunk(s) exceed the target because message boundaries are preserved`);
    }
    console.log(`Context Usage: ${((stats.maxChunkTokens / 1000000) * 100).toFixed(1)}% of Gemini 1.5 (1M limit)`);
    console.log('------------------');
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

// Export for tests/scripting
module.exports = {
    normalizeText,
    summarizeTags,
    generateInitials,
    buildMappings,
    processMessages,
    estimateTokens,
    renderOutput,
    splitIntoChunks,
    optimize,
    LEVELS,
    DEFAULT_CHUNK_TOKENS
};

if (require.main === module) run();
