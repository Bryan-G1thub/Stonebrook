import type { OrderStatus, StreamOrder } from "@/dash/streamTypes";

export type TikTokTokens = {
  access_token: string;
  access_expires: number;
  refresh_token: string;
  refresh_expires: number;
  seller?: string;
  shop_cipher?: string;
  shop_name?: string;
};

export type OrderParts = {
  sale: number;
  lines: { label: string; amount: number; flag: boolean }[];
  flag: boolean;
};

export type TikTokLineItem = {
  id?: string;
  product_id?: string | number;
  product_name?: string;
  sku_name?: string;
  seller_sku?: string;
};

export type TikTokRawOrder = {
  id: string;
  status?: string;
  create_time?: number;
  user_id?: string | number;
  buyer_email?: string;
  recipient_address?: { name?: string };
  payment?: Record<string, unknown>;
  line_items?: TikTokLineItem[];
};

export type IngestOrder = StreamOrder & {
  parts?: OrderParts;
};

export type PollStatus = {
  connected: boolean;
  shopName: string | null;
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
  orderCount?: number;
};

export type { OrderStatus };
