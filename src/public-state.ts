import type { BotActionCandidate, BotRequest } from './schemas.js';

export type JsonObject = Record<string, unknown>;
type MaterialInventory = Readonly<Record<string, number>>;

type PublicPlayer = {
  id: string;
  victoryPoints: number;
  inventory: MaterialInventory;
  progressHand: readonly JsonObject[];
  raw: JsonObject;
};

export type PublicStateModel = {
  request: BotRequest;
  ownPlayer: PublicPlayer;
  players: ReadonlyMap<string, PublicPlayer>;
  board: JsonObject;
  hexes: JsonObject;
  intersections: JsonObject;
  edges: JsonObject;
  victoryTarget: number;
};

const EMPTY_PLAYER: PublicPlayer = {
  id: '',
  victoryPoints: 0,
  inventory: {},
  progressHand: [],
  raw: {},
};

/** Material cost of each building action. */
export const BUILD_COSTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  buildRoad: { lumber: 1, brick: 1 },
  buildSettlement: { lumber: 1, brick: 1, wool: 1, grain: 1 },
  buildCity: { ore: 3, grain: 2 },
  recruitKnight: { wool: 1, ore: 1 },
  activateKnight: { grain: 1 },
};

const MODEL_CACHE = new WeakMap<BotRequest, PublicStateModel>();

/** The request's model, built once per request (callers only read it). */
export function publicStateModelFor(request: BotRequest): PublicStateModel {
  let model = MODEL_CACHE.get(request);
  if (model === undefined) {
    model = buildPublicStateModel(request);
    MODEL_CACHE.set(request, model);
  }
  return model;
}

export function buildPublicStateModel(request: BotRequest): PublicStateModel {
  const rawPlayers = objectField(request.state, 'players') ?? {};
  const players = new Map<string, PublicPlayer>();
  for (const [id, value] of Object.entries(rawPlayers)) {
    const raw = asObject(value) ?? {};
    const inventory = {
      ...(numericRecord(objectField(raw, 'resources')) ?? {}),
      ...(numericRecord(objectField(raw, 'commodities')) ?? {}),
    };
    players.set(id, {
      id,
      victoryPoints: numberField(raw, 'victoryPoints') ?? 0,
      inventory,
      progressHand: Array.isArray(raw.progressHand)
        ? raw.progressHand.map(asObject).filter((card): card is JsonObject => card !== undefined)
        : [],
      raw,
    });
  }
  const board = objectField(request.state, 'board') ?? {};
  return {
    request,
    ownPlayer: players.get(request.playerId) ?? { ...EMPTY_PLAYER, id: request.playerId },
    players,
    board,
    hexes: objectField(board, 'hexes') ?? {},
    intersections: objectField(board, 'intersections') ?? {},
    edges: objectField(board, 'edges') ?? {},
    victoryTarget: numberField(request.state, 'victoryPointsTarget') ?? 13,
  };
}

/** Total order for equally valued actions. Wire IDs often follow lobby order,
 * so different targets tie by turn order after the actor before considering IDs.
 * Grouping by action type first keeps the comparator transitive across families. */
export function compareActionTies(
  model: PublicStateModel,
  left: BotActionCandidate,
  right: BotActionCandidate
): number {
  const family = left.type.localeCompare(right.type);
  if (family !== 0) return family;
  const actingSeat = numberField(model.ownPlayer.raw, 'seatIndex');
  const turnKey = (action: BotActionCandidate): readonly [number, number] => {
    const targetId = stringField(action, 'targetPlayerId') ?? stringField(action, 'responderId');
    const target = targetId === undefined ? undefined : model.players.get(targetId);
    const seat = numberField(target?.raw, 'seatIndex');
    if (seat === undefined) return [2, 0];
    return [actingSeat === undefined || seat > actingSeat ? 0 : 1, seat];
  };
  const a = turnKey(left);
  const b = turnKey(right);
  return a[0] - b[0] || a[1] - b[1] || left.id.localeCompare(right.id);
}

export function intersectionProduction(model: PublicStateModel, intersectionId: string): number {
  const intersection = asObject(model.intersections[intersectionId]);
  return stringArray(intersection?.adjacentHexIds).reduce((total, hexId) => {
    const hex = asObject(model.hexes[hexId]);
    const token = numberField(hex, 'numberToken');
    if (token === undefined || token === 7) return total;
    const pips = 6 - Math.abs(7 - token);
    return total + Math.max(0, pips) * (hex?.robberPresent === true ? 0.2 : 1);
  }, 0);
}

export function playerProduction(model: PublicStateModel, playerId: string): number {
  return Object.entries(model.intersections).reduce<number>((total, [intersectionId, value]) => {
    const intersection = asObject(value);
    const building = asObject(intersection?.building);
    if (stringField(building, 'ownerPlayerId') !== playerId) return total;
    const multiplier = stringField(building, 'type') === 'city' ? 2 : 1;
    return total + intersectionProduction(model, intersectionId) * multiplier;
  }, 0);
}

export function adjacentIntersectionIds(model: PublicStateModel, edgeId: string): string[] {
  const edge = asObject(model.edges[edgeId]);
  return [stringField(edge, 'intersectionA'), stringField(edge, 'intersectionB')].filter(
    (id): id is string => id !== undefined
  );
}

export function asObject(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

export function objectField(value: JsonObject | undefined, field: string): JsonObject | undefined {
  return asObject(value?.[field]);
}

export function stringField(value: JsonObject | undefined, field: string): string | undefined {
  const item = value?.[field];
  return typeof item === 'string' ? item : undefined;
}

export function numberField(value: JsonObject | undefined, field: string): number | undefined {
  const item = value?.[field];
  return typeof item === 'number' ? item : undefined;
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function numericRecord(value: JsonObject | undefined): Record<string, number> | undefined {
  if (value === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number')
  );
}
