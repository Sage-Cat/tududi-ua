'use strict';

// Fuzzy name matching for possible duplicate tasks: word overlap (Jaccard)
// and character trigram overlap (Dice), whichever is higher. Works for any
// script, Ukrainian included.

function normalize(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFKC')
        .replace(/[\p{P}\p{S}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function words(text) {
    return new Set(
        normalize(text)
            .split(' ')
            .filter((w) => w.length > 1)
    );
}

function trigrams(text) {
    const s = ` ${normalize(text)} `;
    const out = new Set();
    for (let i = 0; i < s.length - 2; i++) out.add(s.slice(i, i + 3));
    return out;
}

function intersectionSize(a, b) {
    let n = 0;
    for (const x of a) if (b.has(x)) n++;
    return n;
}

function similarity(a, b) {
    const na = normalize(a);
    const nb = normalize(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    const wa = words(a);
    const wb = words(b);
    const union = wa.size + wb.size - intersectionSize(wa, wb);
    const jaccard = union ? intersectionSize(wa, wb) / union : 0;
    const ta = trigrams(a);
    const tb = trigrams(b);
    const dice =
        ta.size + tb.size
            ? (2 * intersectionSize(ta, tb)) / (ta.size + tb.size)
            : 0;
    return Math.max(jaccard, dice);
}

// Tasks resembling a name, best match first.
function matchName(name, tasks, { threshold = 0.55, limit = 10 } = {}) {
    return tasks
        .map((task) => ({ task, similarity: similarity(name, task.name) }))
        .filter((m) => m.similarity >= threshold)
        .sort((x, y) => y.similarity - x.similarity)
        .slice(0, limit);
}

// Pairs of tasks that look alike, most alike first.
function findPairs(tasks, { threshold = 0.6, limit = 50 } = {}) {
    const prepared = tasks.map((task) => ({
        task,
        norm: normalize(task.name),
        words: words(task.name),
        grams: trigrams(task.name),
    }));
    const pairs = [];
    for (let i = 0; i < prepared.length; i++) {
        for (let j = i + 1; j < prepared.length; j++) {
            const a = prepared[i];
            const b = prepared[j];
            if (!a.norm || !b.norm) continue;
            let score;
            if (a.norm === b.norm) {
                score = 1;
            } else {
                const wi = intersectionSize(a.words, b.words);
                const wu = a.words.size + b.words.size - wi;
                const gi = intersectionSize(a.grams, b.grams);
                score = Math.max(
                    wu ? wi / wu : 0,
                    a.grams.size + b.grams.size
                        ? (2 * gi) / (a.grams.size + b.grams.size)
                        : 0
                );
            }
            if (score >= threshold)
                pairs.push({ a: a.task, b: b.task, similarity: score });
        }
    }
    return pairs.sort((x, y) => y.similarity - x.similarity).slice(0, limit);
}

module.exports = { normalize, similarity, matchName, findPairs };
