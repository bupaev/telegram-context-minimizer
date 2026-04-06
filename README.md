# Telegram Context Minimizer

Deterministically minimize Telegram JSON exports into LLM-friendly text or compact JSON while preserving speaker identity and conversation flow.

## Usage

```bash
node telegram-context-minimizer.js <path_to_export.json> [--level=low|medium|high] [--format=text|json] [--chunk-tokens=200000]
```

### Options

| Flag       | Description                    | Default        |
| :--------- | :----------------------------- | :------------- |
| `input`    | The Telegram export JSON file. | **Required**   |
| `--level`  | `low`, `medium`, or `high`.    | `high`         |
| `--format` | `text` or `json`.              | Based on level |
| `--chunk-tokens` | Maximum estimated tokens per output file before splitting into parts. | `200000` |

## Optimization Levels

### 🟢 Low (`--level=low`)
Best for human-readable archival or pre-processing.
- **Names**: Full Names preserved.
- **Handles**: Kept as-is.
- **Metadata**: Detailed Reactions and Media tags kept.
- **Structure**: No message merging.
- **Output**: Formatted JSON.

### 🟡 Medium (`--level=medium`)
Balanced readability and token savings.
- **Names**: Replaced with unique Initials.
- **Handles**: Summarized and mapped to Initials.
- **Metadata**: Kept in summary format (e.g., `[Media: Photo]`).
- **Structure**: Consecutive messages from the same user are merged.
- **Output**: Plain Text.

### 🔴 High (`--level=high`) - *Recommended for AI*
Maximum token efficiency for large datasets.
- **Names**: Replaced with unique Initials.
- **Handles**: Optimized and mapped.
- **Metadata**: Stripped from message text.
- **Structure**: Aggressive message merging and whitespace minification.
- **Output**: Minified Plain Text.

## Technical Details

### Token Estimation
The script uses a custom heuristic for Gemini's tokenization:
- **Cyrillic (Russian)**: ~0.85 tokens/char.
- **Latin (English)**: ~0.25 tokens/char (4 chars per token).
- **Structure/Symbols**: ~0.5 tokens/char.

### Handle Inference
The tool automatically attempts to map handles (e.g., `@ebashmakov`) to the sender's initials (e.g., `EB`) by searching for name substrings. If no match is found, the handle is left as-is.

### Output Chunking
By default, the minimizer splits large outputs into multiple files when an output file would exceed about `200000` estimated tokens. Chunks are written as standalone files with suffixes like `_part1`, `_part2`, and so on.

Use `--chunk-tokens=<number>` to control the target chunk size.
Chunking is best-effort on message boundaries, so a single very large message or merged block can still exceed the target.

## Verification
Run tests to ensure everything is working correctly:
```bash
node --test telegram-context-minimizer.test.js
```

## Examples

### 📥 Input (`chat.json`)
A real Telegram export is verbose and structurally complex:
```json
{
  "messages": [
    {
      "id": 101,
      "type": "message",
      "date": "2026-01-10T11:53:54",
      "date_unixtime": "1768042434",
      "edited": "2026-01-10T12:01:05",
      "edited_unixtime": "1768042865",
      "from": "Alice",
      "from_id": "user12345678",
      "text": "Can you check the PR?",
      "text_entities": [
        { "type": "plain", "text": "Can you check the PR?" }
      ],
      "reactions": [{ "emoji": "👍", "count": 1 }]
    },
    {
      "id": 102,
      "type": "message",
      "date": "2026-01-10T11:55:12",
      "date_unixtime": "1768042512",
      "from": "Alice",
      "from_id": "user12345678",
      "reply_to_message_id": 101,
      "text": "Also check @bsmith's comments.",
      "text_entities": [
        { "type": "plain", "text": "Also check " },
        { "type": "mention", "text": "@bsmith" },
        { "type": "plain", "text": "'s comments." }
      ]
    },
    {
      "id": 103,
      "type": "message",
      "date": "2026-01-10T11:56:03",
      "date_unixtime": "1768042563",
      "from": "John Doe",
      "from_id": "user87654321",
      "reply_to_message_id": 102,
      "photo": "photos/photo_1@10-01-2026_11-56-03.jpg",
      "text": "Sure, I will look at it.",
      "text_entities": [
        { "type": "plain", "text": "Sure, I will look at it." }
      ]
    }
  ]
}
```

### 📤 Output: Low (`--level=low`)
*Preserves full names, message boundaries, and metadata summaries. Useful for detailed review.*
```json
[
  {
    "u": "Alice",
    "m": "[Reactions: 👍(1)] Can you check the PR?"
  },
  {
    "u": "Alice",
    "m": "[Reply to 101] Also check @bsmith's comments."
  },
  {
    "u": "John Doe",
    "m": "[Reply to 102] [Media: Photo] Sure, I will look at it."
  }
]
```

### 📤 Output: Medium (`--level=medium`)
*Uses initials, preserves metadata summaries, and merges consecutive messages from the same sender.*
```text
--- CHAT OPTIMIZATION METADATA ---
LEVEL: MEDIUM
MAPPINGS:
John Doe -> [JD]
Alice -> [A]
-----------------------------------

[A] [Reactions: 👍(1)] Can you check the PR? [Reply to 101] Also check @bsmith's comments.
[JD] [Reply to 102] [Media: Photo] Sure, I will look at it.
```

### 📤 Output: High (`--level=high`)
*Uses initials, strips metadata tags, and aggressively merges for compact AI-friendly text.*
```text
--- CHAT OPTIMIZATION METADATA ---
LEVEL: HIGH
MAPPINGS:
John Doe -> [JD]
Alice -> [A]
-----------------------------------

[A] Can you check the PR? Also check @bsmith's comments.
[JD] Sure, I will look at it.
```
