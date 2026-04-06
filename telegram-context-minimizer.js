const fs = require('fs');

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

/**
 * CORE OPTIMIZATION FUNCTION
 */
function optimize(inputPath, options = {}) {
  const level = options.level || 'high';
  const config = { ...LEVELS[level] };
  if (options.format) config.outputFormat = options.format;

  if (!fs.existsSync(inputPath)) {
    throw new Error(`File not found: ${inputPath}`);
  }

  const rawData = fs.readFileSync(inputPath, 'utf8');
  const data = JSON.parse(rawData);
  const messages = Array.isArray(data) ? data : (data.messages || []);

  const mappings = buildMappings(messages);
  const result = processMessages(messages, mappings, config);
  
  let outputText = '';
  if (config.outputFormat === 'json') {
    outputText = config.minifyJson ? JSON.stringify(result) : JSON.stringify(result, null, 2);
  } else {
    let header = '--- CHAT OPTIMIZATION METADATA ---\n';
    header += `LEVEL: ${level.toUpperCase()}\n`;
    if (config.useInitials) {
        header += 'MAPPINGS:\n';
        for (const [name, init] of Object.entries(mappings.users)) header += `${name} -> [${init}]\n`;
    }
    header += '-----------------------------------\n\n';
    outputText = header + result.map(msg => `[${msg.u}] ${msg.m}`).join('\n');
  }

  const ext = config.outputFormat === 'json' ? '.json' : '.txt';
  const outPath = inputPath.replace(/\.[^/.]+$/, "") + `_minimized_${level}${ext}`;
  fs.writeFileSync(outPath, outputText);

  return {
    outPath,
    outputText,
    initialTokens: estimateTokens(rawData),
    finalTokens: estimateTokens(outputText),
    initialBytes: Buffer.byteLength(rawData, 'utf8'),
    finalBytes: Buffer.byteLength(outputText, 'utf8')
  };
}

/**
 * CLI ENTRY POINT
 */
function run() {
  const args = process.argv.slice(2);
  const options = { input: null, level: 'high', format: null };

  args.forEach(arg => {
    if (arg.startsWith('--level=')) options.level = arg.split('=')[1];
    else if (arg.startsWith('--format=')) options.format = arg.split('=')[1];
    else if (!options.input) options.input = arg;
  });

  if (!options.input) {
    console.error("Usage: node telegram-context-minimizer.js <input.json> [--level=low|medium|high] [--format=text|json]");
    process.exit(1);
  }

  try {
    const stats = optimize(options.input, options);
    console.log(`Optimization Level: ${options.level.toUpperCase()}`);
    console.log(`Saved to ${stats.outPath}`);
    console.log('--- STATISTICS ---');
    console.log(`Tokens: ${stats.initialTokens.toLocaleString()} -> ${stats.finalTokens.toLocaleString()} (${((1 - stats.finalTokens / stats.initialTokens) * 100).toFixed(1)}% reduction)`);
    console.log(`Context Usage: ${((stats.finalTokens / 1000000) * 100).toFixed(1)}% of Gemini 1.5 (1M limit)`);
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
    optimize,
    LEVELS
};

if (require.main === module) run();
