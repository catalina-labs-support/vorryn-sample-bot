import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { championPickAction } from '../src/champion.js';
import { BotRequestSchema } from '../src/schemas.js';

// The champion is checked against stated rules over the 250-request self-play
// corpus. The frozen TypeScript decision oracle and its correction layers were
// retired with the TypeScript reference bot (docs/2026-11-21-ts-oracle-retirement.md).
const corpus = readFileSync(new URL('../fixtures/corpus/self-play.ndjson.gz', import.meta.url));
const requests = gunzipSync(corpus)
  .toString()
  .trim()
  .split('\n')
  .map((line) => z.object({ request: BotRequestSchema }).parse(JSON.parse(line)).request);
assert.equal(requests.length, 250);

// Rule (protocol v3): the champion selects one supplied candidate, and the
// same request always gets the same answer.
let checked = 0;
let notFirst = 0;
for (const [index, request] of requests.entries()) {
  const response = championPickAction(request);
  assert.ok(
    request.validActions.some((action) => action.id === response.actionId),
    `case ${index}: chosen action was not supplied`
  );
  assert.equal(championPickAction(request).actionId, response.actionId, `case ${index}`);
  if (response.actionId !== request.validActions[0]?.id) notFirst++;
  checked++;
}
assert.equal(checked, 250);
// A first-candidate fallback would satisfy both rules; the corpus must not.
assert.ok(notFirst >= 100, `non-first choices: ${notFirst}`);

// Rule (2026-11-20 trade feel, counterOnlyWhenDeclining): when the champion
// would accept an offer, it accepts at the offered terms (action-1) instead of
// countering with a larger ask. These four responses each pair an acceptable
// offer with a larger counter in the supplied pool.
const cardCount = (bundle: unknown) =>
  Array.isArray(bundle)
    ? bundle.reduce(
        (sum: number, item: { count?: number }) =>
          sum + (typeof item.count === 'number' ? item.count : 0),
        0
      )
    : 0;
const acceptAtTerms = new Map([
  [159, 'action-7'],
  [174, 'action-7'],
  [176, 'action-7'],
  [196, 'action-6'],
]);
for (const [index, largerCounter] of acceptAtTerms) {
  const request = requests[index];
  assert.ok(request);
  assert.equal(request.state.pendingDecision?.type, 'domesticTradeResponse');
  const atTerms = request.validActions.find((candidate) => candidate.id === 'action-1');
  const counter = request.validActions.find((candidate) => candidate.id === largerCounter);
  assert.equal(atTerms?.type, 'domesticTradeBid');
  assert.equal(counter?.type, 'domesticTradeBid');
  assert.ok(cardCount(counter?.['offer']) > cardCount(atTerms?.['offer']));
  assert.equal(championPickAction(request).actionId, 'action-1', `case ${index}`);
}
console.log(
  `PASS — champion: ${checked} legal deterministic choices (${notFirst} not first), ${acceptAtTerms.size} accept-at-terms responses`
);
