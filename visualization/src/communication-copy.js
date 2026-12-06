const definitions = [
  {
    term: "handler",
    pattern: /\bhandlers?\b/gi,
    codingOnly: true,
    explanation:
      "The part of a program that handles an incoming request or action.",
  },
  {
    term: "time budget",
    pattern: /\b\d+\s*(?:s|seconds?|ms|milliseconds?)\s+budget\b/gi,
    explanation:
      "The time allowed for an operation before it is treated as taking too long.",
  },
  {
    term: "504",
    pattern: /\b504\b/g,
    codingOnly: true,
    explanation:
      "In a web response, a timeout: the answer did not arrive in time. That alone does not mean the work stopped or was undone.",
  },
  {
    term: "slot",
    pattern: /\bslot\b/gi,
    codingOnly: true,
    explanation:
      "In a job queue, room for one running job. Releasing that space lets another job start.",
  },
  {
    term: "build green",
    pattern: /\b(?:build green|green build)\b/gi,
    explanation:
      "Shorthand for a build check passing. This alone does not mean the app was run or tested from start to finish.",
  },
  {
    term: "PR",
    pattern: /\bPRs?\b/g,
    explanation:
      "In a code review, a pull request: a proposed code change for someone to review.",
  },
  {
    term: "SHA",
    pattern: /\bSHA(?:-1|-256)?\b/g,
    explanation:
      "In Git, a version ID identifying a saved code version. Its exact letters and numbers matter.",
  },
  {
    term: "hash",
    pattern: /\bhash(?:es)?(?=\s*:|\s+(?:IDs?\b|[a-f0-9]{7,40}\b))/gi,
    explanation:
      "An identifier calculated from content. In Git, it can identify a particular saved code change.",
  },
  {
    term: "commit",
    pattern: /\bcommits?\b/gi,
    codingOnly: true,
    explanation: "In Git, a saved code version with its own version ID.",
  },
  {
    term: "branch",
    pattern: /\bbranch(?:es)?\b/gi,
    codingOnly: true,
    explanation:
      "A named line of code changes that can be worked on separately. It does not necessarily mean a separate folder.",
  },
  {
    term: "build",
    pattern: /\b(?:swift build|build (?:check|passed|failed))\b/gi,
    explanation:
      "Turning source code into a program. Passing this check does not by itself prove that the program works correctly.",
  },
  {
    term: "changelog",
    pattern: /\bchangelogs?\b/gi,
    explanation: "A list of changes made between software versions.",
  },
  {
    term: "end-to-end",
    pattern: /\bend[- ]to[- ]end\b/gi,
    explanation:
      "A test of a complete workflow from start to finish. Read the message for which workflow was actually checked.",
  },
  {
    term: "serialize calls",
    pattern:
      /\bserializ(?:e|ing)\b(?=[^.!?\n]{0,70}\b(?:calls?|requests?)\b)/gi,
    explanation:
      "When used about calls or requests, run them one at a time instead of at the same time.",
  },
];

// These spans are opaque source, not prose to explain or reformat. Incomplete
// quotes/fences stay opaque to the end: an excerpt must never guess the rest.
function proseMask(text) {
  const characters = text.split("");
  const hide = (start, end) => {
    for (let i = start; i < end; i++)
      if (characters[i] !== "\n" && characters[i] !== "\r") characters[i] = " ";
  };
  let fence = null;
  for (const line of text.matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!line[0]) continue;
    const opening = line[0].match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fence) {
      hide(line.index, line.index + line[0].length);
      if (
        opening &&
        opening[1][0] === fence[0] &&
        opening[1].length >= fence.length &&
        line[0].slice(opening[0].length).trim() === ""
      )
        fence = null;
    } else if (opening) {
      fence = opening[1];
      hide(line.index, line.index + line[0].length);
    } else if (/^(?: {4}|\t)/.test(line[0])) {
      hide(line.index, line.index + line[0].length);
    }
  }
  const closers = { '"': '"', "'": "'", "“": "”", "‘": "’" };
  for (let i = 0; i < characters.length; i++) {
    const opening = characters[i];
    if (opening === "`") {
      let length = 1;
      while (characters[i + length] === "`") length++;
      const delimiter = "`".repeat(length);
      let end = text.indexOf(delimiter, i + length);
      while (end >= 0 && (text[end - 1] === "`" || text[end + length] === "`"))
        end = text.indexOf(delimiter, end + length);
      const through = end < 0 ? text.length : end + length;
      hide(i, through);
      i = through - 1;
    } else if (
      closers[opening] &&
      !(
        (opening === "'" || opening === "‘") &&
        /[\p{L}\p{N}_]/u.test(text[i - 1] || "")
      )
    ) {
      let end = i + 1;
      for (; end < text.length; end++) {
        if (text[end] === "\\") {
          end++;
          continue;
        }
        if (text[end] === closers[opening]) break;
      }
      hide(i, Math.min(text.length, end + 1));
      i = end;
    }
  }
  return characters.join("");
}

function explainTerms(prose) {
  // Common English words such as "commit" or "branch" need explicit coding
  // context. A promise to commit to a plan must not become a Git operation.
  const coding =
    /\b(?:Git|code|repo(?:sitory)?|pull request|changelog|build green|green build)\b/i.test(
      prose,
    ) ||
    /\b(?:PR|SHA)\b/.test(prose) ||
    /\bcommits?\s+[a-f0-9]{7,40}\b/i.test(prose) ||
    /\bbranch\s+[a-z0-9]+[-/][a-z0-9-]+\b/i.test(prose);
  // No terms from file paths, URLs, flags, or dot/underscore identifiers.
  const words = prose.replace(/\S+/g, (token) =>
    /[/\\_]|[A-Za-z0-9]\.[A-Za-z0-9]|^[@#]|^--?[A-Za-z]/.test(token)
      ? " ".repeat(token.length)
      : token,
  );
  const found = [];
  for (const definition of definitions) {
    if (definition.codingOnly && !coding) continue;
    definition.pattern.lastIndex = 0;
    const match = definition.pattern.exec(words);
    if (match)
      found.push({
        index: match.index,
        term: definition.term,
        explanation: definition.explanation,
      });
  }
  if (found.some(({ term }) => term === "build green")) {
    const generic = found.findIndex(({ term }) => term === "build");
    if (generic >= 0) found.splice(generic, 1);
  }
  return found
    .sort((a, b) => a.index - b.index)
    .map(({ term, explanation }) => ({ term, explanation }));
}

function spaceNumberedList(text, prose) {
  const breaks = [];
  let expected = 1;
  for (const match of prose.matchAll(/\((\d{1,2})\)[ \t]+/g)) {
    const number = Number(match[1]);
    const prefix = prose.slice(0, match.index);
    if (match.index && !/\s$/.test(prefix)) continue;
    if (expected === 1 && !/(?:^|\n|:)[ \t]*$/.test(prefix)) continue;
    if (number !== expected) continue;
    breaks.push(match.index);
    expected++;
  }
  let result = text;
  for (const index of breaks.reverse()) {
    const prefix = result.slice(0, index).replace(/[ \t]+$/, "");
    result =
      prefix +
      (prefix && !prefix.endsWith("\n") ? "\n" : "") +
      result.slice(index);
  }
  return result;
}

const label = (value, fallback) =>
  typeof value === "string" && value.trim()
    ? value.replace(/\s+/g, " ").trim()
    : fallback;
const deliveryLabels = new Map([
  ["delivered", "Delivery confirmed."],
  ["held", "Held; delivery is not confirmed."],
  ["failed", "Delivery failed."],
]);

/** Plain-language framing, not an inferred summary of message content.
 * Render these strings with textContent. The caller retains the exact original.
 * Routing decisions/addressing/modes do not prove receipt or bypass of JEV;
 * delivery and sender verification are independent, explicit observations.
 */
export function formatCommunication(event = {}) {
  const source = event && typeof event === "object" ? event : {};
  const text = typeof source.text === "string" ? source.text : "";
  const excerpt = source.textTruncated === true;
  const delivery =
    deliveryLabels.get(source.delivery) || "Delivery not confirmed.";
  const verification =
    source.verified === true
      ? "Sender verified."
      : source.verified === false
        ? "Sender not verified."
        : "Sender verification not reported.";
  const prose = proseMask(text);
  return {
    heading: `Message from ${label(source.fromTitle, "an unknown sender")} to ${label(source.toTitle, "an unknown recipient")}`,
    status: `${delivery} ${verification}${excerpt ? " Excerpt only; some message text is missing." : ""}`,
    readableText: text.trim()
      ? spaceNumberedList(text, prose)
      : "No message text was supplied.",
    textLabel: excerpt ? "Message excerpt" : "Message text",
    excerpt,
    glossary: explainTerms(prose),
  };
}
