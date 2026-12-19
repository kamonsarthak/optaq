export type Kind = 'text' | 'image' | 'file';

/** Something that was sent, in either direction. */
export interface Item {
  id: string;
  /** Items picked together share a batch, so the UI can group them. */
  batch: string;
  kind: Kind;
  /** 'laptop' or a device id. */
  from: string;
  fromName: string;
  /** Device ids this was sent to. Empty when the laptop is the recipient. */
  to: string[];
  /** Device ids that confirmed they received it. */
  delivered: string[];
  createdAt: number;
  text?: string;
  name?: string;
  size?: number;
  mime?: string;
  /** A small preview exists, so lists never have to load the full picture. */
  thumb?: boolean;
  /** The laptop's copy of a file it sent was cleared to save space. */
  gone?: boolean;
}

export interface DeviceInfo {
  id: string;
  name: string;
  online: boolean;
  pairedAt: number;
  lastSeen: number;
}

/** A phone upload that is still arriving. */
export interface Transfer {
  id: string;
  batch: string;
  name: string;
  mime: string;
  size: number;
  received: number;
  from: string;
  fromName: string;
  startedAt: number;
}

export type ServerMessage =
  | { type: 'hello'; items: Item[]; devices: DeviceInfo[]; transfers: Transfer[]; dir?: string; me?: DeviceInfo }
  | { type: 'item'; item: Item }
  | { type: 'remove'; ids: string[] }
  | { type: 'devices'; devices: DeviceInfo[] }
  | { type: 'transfer'; transfer: Transfer }
  | { type: 'transfer-end'; id: string }
  | { type: 'ping' };

export type ClientMessage = { type: 'ack'; ids: string[] };

export interface PairCode {
  url: string;
  svg: string;
  expiresAt: number;
  addresses: string[];
}

/** WebSocket close code used when a phone is no longer paired. */
export const CLOSE_UNPAIRED = 4401;
