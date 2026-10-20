import { displayRoomName } from '../house/names';
/** Types and indices for LoxAPP3.json. */
export interface LoxRoom { uuid: string; name: string; image?: string; defaultRating?: number; isFavorite?: boolean; type?: number }
export interface LoxCategory { uuid: string; name: string; image?: string; type?: string; color?: string; defaultRating?: number; isFavorite?: boolean }

export interface StatisticOutput { id: number; name: string; format?: string; uuid?: string; visuType?: number }
export interface Statistic { frequency: number; outputs: StatisticOutput[] }
export interface StatisticV2Group { id: string | number; mode: number; accumulated?: boolean; activeSince?: number; dataPoints: { title: string; format?: string; output: string }[] }
export interface StatisticV2 { groups: StatisticV2Group[] }

export interface LoxControl {
  uuidAction: string;
  name: string;
  type: string;
  room?: string;
  cat?: string;
  isFavorite?: boolean;
  isSecured?: boolean;
  defaultRating?: number;
  states?: Record<string, string | string[]>;
  details?: Record<string, any> & { format?: string; hasHistory?: boolean };
  statistic?: Statistic;
  statisticV2?: StatisticV2;
  subControls?: Record<string, LoxControl>;
  restrictions?: number;
}

export interface LoxStructure {
  lastModified: string;
  msInfo?: { serialNr?: string; msName?: string; projectName?: string; location?: string; currency?: string; tempUnit?: number; swVersion?: string; remoteUrl?: string; [k: string]: any };
  globalStates?: Record<string, string>;
  rooms: Record<string, LoxRoom>;
  cats: Record<string, LoxCategory>;
  controls: Record<string, LoxControl>;
}

export interface StateRef { controlUuid: string; name: string; subControlOf?: string }

export class StructureModel {
  readonly controls = new Map<string, LoxControl>();
  readonly rooms: LoxRoom[];
  readonly cats = new Map<string, LoxCategory>();
  readonly roomMap = new Map<string, LoxRoom>();
  readonly stateIndex = new Map<string, StateRef>();
  readonly parentOf = new Map<string, string>();

  constructor(readonly raw: LoxStructure) {
    this.rooms = Object.entries(raw.rooms ?? {}).map(([uuid, r]) => ({ ...r, uuid: r.uuid ?? uuid }));
    for (const r of this.rooms) this.roomMap.set(r.uuid, r);
    for (const [uuid, c] of Object.entries(raw.cats ?? {})) this.cats.set(uuid, { ...c, uuid: c.uuid ?? uuid });
    for (const [uuid, c] of Object.entries(raw.controls ?? {})) this.addControl({ ...c, uuidAction: c.uuidAction ?? uuid });
  }

  private addControl(c: LoxControl, parent?: LoxControl): void {
    this.controls.set(c.uuidAction, c);
    if (parent) this.parentOf.set(c.uuidAction, parent.uuidAction);
    for (const [name, v] of Object.entries(c.states ?? {})) {
      for (const u of Array.isArray(v) ? v : [v]) {
        if (typeof u === 'string') this.stateIndex.set(u, { controlUuid: c.uuidAction, name, subControlOf: parent?.uuidAction });
      }
    }
    for (const [subKey, sc] of Object.entries(c.subControls ?? {})) {
      const sub = { ...sc, uuidAction: sc.uuidAction ?? subKey, room: sc.room ?? c.room, cat: sc.cat ?? c.cat, isSecured: sc.isSecured ?? c.isSecured };
      c.subControls![subKey] = sub;
      this.addControl(sub, c);
    }
  }

  /** Top-level controls (visible in the UI); sub controls are excluded. */
  get topLevelControls(): LoxControl[] {
    return [...this.controls.values()].filter((c) => !this.parentOf.has(c.uuidAction) && !((c.restrictions ?? 0) & 1));
  }

  controlsInRoom(roomUuid: string): LoxControl[] {
    return this.topLevelControls.filter((c) => c.room === roomUuid);
  }

  stateUuid(control: LoxControl, name: string): string | undefined {
    const v = control.states?.[name];
    return Array.isArray(v) ? v[0] : v;
  }

  allStateUuids(): string[] {
    return [...this.stateIndex.keys()];
  }

  roomName(c: LoxControl): string | undefined {
    return c.room ? this.roomMap.get(c.room)?.name : undefined;
  }

  /** The room as a person reads it: trimmed, level prefix removed (P1-10). Use this for everything on screen and in aria labels. */
  roomLabel(c: LoxControl): string | undefined {
    return displayRoomName(this.roomName(c)) || undefined;
  }

  category(c: LoxControl): LoxCategory | undefined {
    return c.cat ? this.cats.get(c.cat) : undefined;
  }
}

/** Convert the lastModified string for cache comparison. */
export function versionFromLoxAppVersion(value: unknown): string {
  return String(value ?? '').replace(/^"|"$/g, '');
}
