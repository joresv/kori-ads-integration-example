import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";

/** A seller of our (fictional) shop platform, Tikala. `merchantId` is the `mer_…` id Kori Ads gave once they connected Facebook. */
export interface Seller {
  id: string;
  shopName: string;
  ownerName: string;
  city: string;
  merchantId: string | null;
  connectedAt: string | null;
}

/** A Connect session we started: we keep the `state` to refuse a forged return. */
export interface PendingConnect {
  state: string;
  idempotencyKey: string;
  sellerId: string;
  sessionId: string;
  createdAt: string;
}

/** A webhook delivery we received, kept to show it (and to drop a second delivery of the same event). */
export interface ReceivedEvent {
  id: string;
  type: string;
  receivedAt: string;
  deliveryId: string | null;
  signatureValid: boolean;
  signatureProblem: string | null;
  duplicate: boolean;
  body: unknown;
}

export type OrderStatus = "PLACED" | "CONFIRMED" | "DELIVERED" | "CANCELED" | "RETURNED";

/** What may follow each status of an order in our back office. */
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ["CONFIRMED", "CANCELED"],
  CONFIRMED: ["DELIVERED", "CANCELED"],
  DELIVERED: ["RETURNED"],
  CANCELED: [],
  RETURNED: [],
};

/** An order of a seller's shop. The buyer's name stays here: Kori Ads never receives it. */
export interface Order {
  reference: string;
  sellerId: string;
  buyerName: string;
  /** The `utm_campaign` of the address the buyer came by, when an ad brought them. */
  campaignId: string | null;
  /** ×100, as in the API. */
  amount: number;
  currency: string;
  status: OrderStatus;
  reason: string | null;
  statusAt: string;
  reportedAt: string | null;
  /** Why the last report failed; null once Kori Ads took it. */
  reportError: string | null;
}

interface Data {
  orders: Order[];
  sellers: Seller[];
  pendingConnects: PendingConnect[];
  events: ReceivedEvent[];
  /** The `whsec_…` secret of each endpoint this app created (shown only once by the API). Lives in data/ (git-ignored). */
  webhookSecrets: Record<string, string>;
}

const DEMO_SELLERS: Seller[] = [
  { id: "seller_awa", shopName: "Awa Wax Couture", ownerName: "Awa", city: "Abidjan", merchantId: null, connectedAt: null },
  { id: "seller_koffi", shopName: "Koffi Sneakers", ownerName: "Koffi", city: "Lomé", merchantId: null, connectedAt: null },
  { id: "seller_mariam", shopName: "Mariam Beauty", ownerName: "Mariam", city: "Douala", merchantId: null, connectedAt: null },
];

/** The platform's own data, in one JSON file (data/db.json). A real platform would use its database. */
export class Store {
  private data: Data;

  constructor(private readonly file = join(process.env.DATA_DIR ?? join(process.cwd(), "data"), "db.json")) {
    this.data = this.load();
  }

  sellers(): Seller[] {
    return this.data.sellers;
  }

  seller(id: string): Seller | undefined {
    return this.data.sellers.find((seller) => seller.id === id);
  }

  sellerByMerchant(merchantId: string): Seller | undefined {
    return this.data.sellers.find((seller) => seller.merchantId === merchantId);
  }

  addSeller(shopName: string, ownerName: string, city: string): Seller {
    const seller: Seller = { id: `seller_${randomBytes(4).toString("hex")}`, shopName, ownerName, city, merchantId: null, connectedAt: null };
    this.data.sellers.push(seller);
    this.save();
    return seller;
  }

  linkMerchant(sellerId: string, merchantId: string | null): void {
    const seller = this.seller(sellerId);
    if (!seller) return;
    seller.merchantId = merchantId;
    seller.connectedAt = merchantId ? new Date().toISOString() : null;
    this.save();
  }

  /** A random, unguessable state for a Connect session; the same one again for the same Idempotency-Key (a resubmitted form). */
  stateFor(idempotencyKey: string): string {
    return this.data.pendingConnects.find((item) => item.idempotencyKey === idempotencyKey)?.state ?? randomUUID().replace(/-/g, "");
  }

  rememberConnect(pending: PendingConnect): void {
    const cutoff = Date.now() - 60 * 60_000;
    this.data.pendingConnects = this.data.pendingConnects.filter((item) => Date.parse(item.createdAt) > cutoff);
    if (!this.data.pendingConnects.some((item) => item.state === pending.state && item.sessionId === pending.sessionId)) this.data.pendingConnects.push(pending);
    this.save();
  }

  /** The pending Connect with this state and session, removed (a state works once). */
  takeConnect(state: string, sessionId: string): PendingConnect | undefined {
    const found = this.data.pendingConnects.find((item) => item.state === state && item.sessionId === sessionId);
    if (found) {
      this.data.pendingConnects = this.data.pendingConnects.filter((item) => item !== found);
      this.save();
    }
    return found;
  }

  events(): ReceivedEvent[] {
    return this.data.events;
  }

  hasEvent(id: string): boolean {
    return this.data.events.some((event) => event.id === id && !event.duplicate);
  }

  addEvent(event: ReceivedEvent): void {
    this.data.events.unshift(event);
    this.data.events = this.data.events.slice(0, 200);
    this.save();
  }

  orders(): Order[] {
    return this.data.orders;
  }

  order(reference: string): Order | undefined {
    return this.data.orders.find((order) => order.reference === reference);
  }

  addOrder(order: Pick<Order, "sellerId" | "buyerName" | "campaignId" | "amount" | "currency">): Order {
    const added: Order = { ...order, reference: `T-${randomBytes(4).toString("hex")}`, status: "PLACED", reason: null, statusAt: new Date().toISOString(), reportedAt: null, reportError: null };
    this.data.orders.unshift(added);
    this.data.orders = this.data.orders.slice(0, 200);
    this.save();
    return added;
  }

  /** Moves an order to its next status; undefined when that status cannot follow the current one. */
  moveOrder(reference: string, status: OrderStatus, reason: string | null): Order | undefined {
    const order = this.order(reference);
    if (!order || !NEXT_STATUSES[order.status].includes(status)) return undefined;
    Object.assign(order, { status, reason, statusAt: new Date().toISOString(), reportedAt: null, reportError: null });
    this.save();
    return order;
  }

  markReported(reference: string, error: string | null): void {
    const order = this.order(reference);
    if (!order) return;
    order.reportedAt = error ? null : new Date().toISOString();
    order.reportError = error;
    this.save();
  }

  webhookSecrets(): Record<string, string> {
    return this.data.webhookSecrets;
  }

  keepWebhookSecret(endpointId: string, secret: string): void {
    this.data.webhookSecrets[endpointId] = secret;
    this.save();
  }

  forgetWebhookSecret(endpointId: string): void {
    if (endpointId in this.data.webhookSecrets) {
      delete this.data.webhookSecrets[endpointId];
      this.save();
    }
  }

  private load(): Data {
    try {
      const data = JSON.parse(readFileSync(this.file, "utf8")) as Data;
      return { orders: data.orders ?? [], sellers: data.sellers ?? [], pendingConnects: data.pendingConnects ?? [], events: data.events ?? [], webhookSecrets: data.webhookSecrets ?? {} };
    } catch {
      return { orders: [], sellers: structuredClone(DEMO_SELLERS), pendingConnects: [], events: [], webhookSecrets: {} };
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(temporary, this.file);
  }
}

export const store = new Store();
