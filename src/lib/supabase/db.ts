import { isClosingDateAllowed } from "../financeMetrics";
import { normalizeCurrency } from "../currency";
import { createClient } from "./client";
import {
  Customer,
  Property,
  FollowUp,
  Deal,
  RentalContract,
  MandateContract,
  User,
} from "../types";
import {
  initialCustomers,
  initialProperties,
  initialFollowUps,
  initialDeals,
  initialRentals,
  initialMandates,
  initialUsers,
} from "../mockData";

export const supabase = createClient();

// ==========================================
// 1. BAĞLANTI DURUMU & SAĞLIK KONTROLÜ (HEALTH CHECK)
// ==========================================
export interface SupabaseHealthStatus {
  isConnected: boolean;
  latencyMs: number;
  statusText: string;
  url: string;
  tables: Record<string, boolean>;
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthStatus> {
  const startTime = Date.now();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://qlfuwodxlfxirfvarczd.supabase.co";

  try {
    // Hafif bir sorgu ile bağlantı ve tablo varlığı testi
    const [custRes, propRes, dealRes, rentRes, mandRes] = await Promise.allSettled([
      supabase.from("customers").select("id").limit(1),
      supabase.from("properties").select("id").limit(1),
      supabase.from("deals").select("id").limit(1),
      supabase.from("rentals").select("id").limit(1),
      supabase.from("mandates").select("id").limit(1),
    ]);

    const latencyMs = Date.now() - startTime;

    const tables: Record<string, boolean> = {
      customers: custRes.status === "fulfilled" && !custRes.value.error,
      properties: propRes.status === "fulfilled" && !propRes.value.error,
      deals: dealRes.status === "fulfilled" && !dealRes.value.error,
      rentals: rentRes.status === "fulfilled" && !rentRes.value.error,
      mandates: mandRes.status === "fulfilled" && !mandRes.value.error,
    };

    const hasAnyTable = Object.values(tables).some(Boolean);

    return {
      isConnected: true,
      latencyMs,
      url,
      statusText: hasAnyTable
        ? "Bulut PostgreSQL Veritabanı Canlı & Tablolar Hazır"
        : "Supabase Bağlantısı Açık (SQL Şeması Çalıştırılmayı Bekliyor)",
      tables,
    };
  } catch (err: any) {
    return {
      isConnected: false,
      latencyMs: Date.now() - startTime,
      url,
      statusText: `Bağlantı Kurulamadı: ${err?.message || "Ağ hatası"}`,
      tables: {
        customers: false,
        properties: false,
        deals: false,
        rentals: false,
        mandates: false,
      },
    };
  }
}

// ==========================================
// 2. MÜŞTERİLER (CUSTOMERS)
// ==========================================
export async function getCustomers(): Promise<Customer[]> {
  try {
    const { data, error } = await supabase.from("customers").select("*");

    if (error || !data) {
      return [];
    }
    return data.map((c: any) => {
      const isAlsoBuyer =
        c.isAlsoBuyer !== undefined
          ? Boolean(c.isAlsoBuyer)
          : c.is_also_buyer !== undefined
          ? Boolean(c.is_also_buyer)
          : c.category === "SELLER_AND_BUYER" || c.category === "TENANT_AND_BUYER";
      return {
        ...c,
        isAlsoBuyer,
      };
    }) as Customer[];
  } catch {
    return [];
  }
}

export async function saveCustomer(customer: Partial<Customer>): Promise<boolean> {
  try {
    const payload: any = { ...customer };
    if (customer.isAlsoBuyer !== undefined) {
      payload.isAlsoBuyer = Boolean(customer.isAlsoBuyer);
      payload.is_also_buyer = Boolean(customer.isAlsoBuyer);
    }
    const { error } = await supabase.from("customers").upsert(payload);
    if (!error) return true;
    if (error.code === "PGRST204" || error.message?.includes("column")) {
      const { isAlsoBuyer, is_also_buyer, ...safeCust } = payload;
      const { error: safeErr } = await supabase.from("customers").upsert(safeCust);
      return !safeErr;
    }
    return false;
  } catch {
    return false;
  }
}

export async function deleteCustomerFromDb(id: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("customers").delete().eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

// ==========================================
// 3. PORTFÖYLER (PROPERTIES)
// ==========================================
export async function getProperties(): Promise<Property[]> {
  try {
    const { data, error } = await supabase.from("properties").select("*");

    if (error || !data) {
      return [];
    }
    return data as Property[];
  } catch {
    return [];
  }
}

export async function saveProperty(property: Partial<Property>): Promise<boolean> {
  try {
    const cleanProp: any = { ...property };
    if (cleanProp.ownerCustomerId === undefined) {
      cleanProp.ownerCustomerId = null;
    }
    const { error } = await supabase.from("properties").upsert(cleanProp).select("id").single();
    if (!error) return true;
    if (error.code === "PGRST204" || error.message?.includes("column")) {
      const { linkedPropertyId, ...safeProp } = cleanProp;
      const { error: safeErr } = await supabase.from("properties").upsert(safeProp).select("id").single();
      if (safeErr) console.warn("Supabase safe upsert error:", safeErr);
      return !safeErr;
    }
    console.warn("Supabase saveProperty error:", error);
    return false;
  } catch (err) {
    console.warn("Supabase saveProperty exception:", err);
    return false;
  }
}

export async function updatePropertyPublication(id: string, updatedAt: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("properties")
      .update({ status: "AVAILABLE", deletedAt: null, updatedAt })
      .eq("id", id).select("id").single();
    return !error;
  } catch {
    return false;
  }
}

export async function updateRentalActivity(id: string, active: boolean): Promise<boolean> {
  try {
    const update = supabase.from("rentals").update({ active }).eq("id", id);
    const expected = active ? update.eq("active", false) : update.or("active.eq.true,active.is.null");
    const { error } = await expected.select("id").single();
    return !error;
  } catch {
    return false;
  }
}

export async function deletePropertyFromDb(id: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("properties").delete().eq("id", id);
    if (error) console.warn("Supabase deleteProperty error:", error);
    return !error;
  } catch (err) {
    console.warn("deletePropertyFromDb exception:", err);
    return false;
  }
}

// ==========================================
// 4. AJANDA & TAKİPLER (FOLLOW UPS)
// ==========================================
const followUpMetadataPrefix = "[FOLLOW_UP:";

export function decodeFollowUp(row: FollowUp): FollowUp {
  const feedback = row.feedback ?? "";
  if (!feedback.startsWith(followUpMetadataPrefix)) return row;
  const end = feedback.indexOf("]\n");
  if (end < 0) return row;
  try {
    const metadata = JSON.parse(feedback.slice(followUpMetadataPrefix.length, end));
    return {
      ...row,
      isRecurring: metadata.isRecurring,
      recurrenceRule: metadata.recurrenceRule,
      recurrenceGroupId: metadata.recurrenceGroupId,
      recurrenceIndex: metadata.recurrenceIndex,
      feedback: feedback.slice(end + 2),
    };
  } catch {
    return row;
  }
}

function encodeFollowUp(followUp: Partial<FollowUp>) {
  const { isRecurring, recurrenceRule, recurrenceGroupId, recurrenceIndex, ...columns } = followUp;
  if (isRecurring || recurrenceGroupId) {
    columns.feedback = followUpMetadataPrefix + JSON.stringify({
      isRecurring, recurrenceRule, recurrenceGroupId, recurrenceIndex,
    }) + "]\n" + (columns.feedback ?? "");
  }
  return columns;
}

export async function getFollowUps(): Promise<FollowUp[] | null> {
  try {
    const { data, error } = await supabase.from("follow_ups").select("*");
    return error || !data ? null : data.map(decodeFollowUp);
  } catch {
    return null;
  }
}

export async function insertFollowUps(entries: FollowUp[]): Promise<FollowUp[] | null> {
  try {
    const { data, error } = await supabase.from("follow_ups").insert(entries.map(encodeFollowUp)).select("*");
    return error || data?.length !== entries.length ? null : data.map(decodeFollowUp);
  } catch {
    return null;
  }
}

export async function updateFollowUpInDb(existing: FollowUp, updates: Partial<FollowUp>): Promise<FollowUp | null> {
  try {
    const payload = "feedback" in updates
      ? encodeFollowUp({
          ...updates,
          isRecurring: existing.isRecurring,
          recurrenceRule: existing.recurrenceRule,
          recurrenceGroupId: existing.recurrenceGroupId,
          recurrenceIndex: existing.recurrenceIndex,
        })
      : encodeFollowUp(updates);
    const { data, error } = await supabase.from("follow_ups").update(payload).eq("id", existing.id).select("*").single();
    return error || !data ? null : decodeFollowUp(data);
  } catch {
    return null;
  }
}

export async function deleteFollowUpsFromDb(ids: string[]): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("follow_ups").delete().in("id", ids).select("id");
    return !error && data?.length === ids.length;
  } catch {
    return false;
  }
}

// ==========================================
// 5. FİNANS & KOMİSYON ANLAŞMALARI (DEALS)
// ==========================================

const SUPABASE_DEAL_COLUMNS = new Set([
  "id", "title", "dealNumber", "dealType", "customerId", "customerName",
  "customerPhone", "propertyId", "propertyTitle", "address", "propertyType",
  "area", "landType", "landlordName", "landlordPhone", "mandateDate",
  "depositDate", "durationText", "leadChannel", "currency", "stage",
  "askingPrice", "offeredPrice", "agreedPrice", "deposit", "commissionRate",
  "commissionExpected", "commissionReceived", "paymentMethod", "collectionDate",
  "portfolioOrigin", "sharingType", "partnerName", "partnerPhone",
  "partnerCompany", "partnerAdvisorId", "partnerAdvisorName",
  "partnerShareRate", "partnerShareAmount", "advisorShareRate",
  "advisorShareAmount", "officeShareRate", "officeShareAmount",
  "brokerApproval", "brokerApprovedAt", "brokerApprovedBy", "paymentDue",
  "closingDate", "closingNotes", "notes", "dealDate", "createdById",
  "createdByName", "createdAt",
  "priceCurrency", "commissionCurrency", "isHistorical", "reportDate",
  "archiveDocumentUrl", "archiveDocumentName"
]);

export async function getDeals(): Promise<Deal[] | null> {
  try {
    const fields = [...SUPABASE_DEAL_COLUMNS].filter((column) => column !== "archiveDocumentUrl");
    const signal = AbortSignal.timeout(15000);
    let { data, error } = await supabase.from("deals").select(fields.join(",")).abortSignal(signal);
    if (error?.code === "42703" || error?.code === "PGRST204") {
      ({ data, error } = await supabase.from("deals").select("*").abortSignal(signal));
    }

    if (error || !data) {
      return null;
    }
    return (data as unknown as (Deal & Record<string, unknown>)[]).map(decodeDeal);
  } catch {
    return null;
  }
}

export async function getDealArchives(): Promise<Array<{ id: string; archiveDocumentUrl: string }>> {
  try {
    const { data, error } = await supabase.from("deals")
      .select("id,archiveDocumentUrl")
      .not("archiveDocumentUrl", "is", null)
      .abortSignal(AbortSignal.timeout(30000));
    return error || !data ? [] : data;
  } catch {
    return [];
  }
}

function readDealMetadata(notes?: string | null) {
  const match = notes?.match(/^\[HISTORICAL:(\{[^\n]*\})\](?:\n|$)/);
  if (!match) return { notes };
  try {
    return { metadata: JSON.parse(match[1]), notes: notes?.slice(match[0].length).replace(/^\n+/, "") };
  } catch {
    return { notes };
  }
}

export function decodeDeal(row: Deal & Record<string, unknown>): Deal {
  const { metadata, notes } = readDealMetadata(row.notes);
  const legacyCurrency = normalizeCurrency(row.currency);
  const priceCurrency = normalizeCurrency(row.priceCurrency ?? row.price_currency ?? metadata?.priceCurrency)
    ?? (legacyCurrency === "TRY" ? "GBP" : legacyCurrency) ?? "GBP";
  const commissionCurrency = normalizeCurrency(row.commissionCurrency ?? row.commission_currency ?? metadata?.commissionCurrency)
    ?? legacyCurrency ?? "GBP";
  return {
    ...row,
    isHistorical: metadata?.isHistorical ?? Boolean(row.isHistorical || row.is_historical),
    reportDate: metadata?.reportDate ?? row.reportDate ?? row.report_date as string | undefined,
    archiveDocumentName: metadata?.archiveDocumentName ?? row.archiveDocumentName ?? row.archive_document_name as string | undefined,
    archiveDocumentUrl: metadata?.archiveDocumentUrl ?? row.archiveDocumentUrl ?? row.archive_document_url as string | undefined,
    exchangeRate: metadata?.exchangeRate ?? row.exchangeRate,
    manualExchangeRate: metadata?.manualExchangeRate ?? null,
    financeRevision: metadata?.financeRevision ?? 0,
    closingRates: metadata?.closingRates ?? row.closingRates,
    currency: commissionCurrency,
    priceCurrency,
    askingPriceCurrency: normalizeCurrency(metadata?.askingPriceCurrency),
    commissionCurrency,
    notes: notes ?? undefined,
  };
}

const revisionPrefix = '[HISTORICAL:{"financeRevision":';

export async function getDealForEdit(id: string) {
  try {
    const { data, error } = await supabase.from("deals").select("*").eq("id", id).single();
    if (error || !data) return null;
    return {
      deal: decodeDeal(data),
      notesIsNull: data.notes == null,
      columns: {
        currency: data.currency,
        priceCurrency: data.priceCurrency,
        commissionCurrency: data.commissionCurrency,
        closingDate: data.closingDate,
        agreedPrice: data.agreedPrice,
        commissionExpected: data.commissionExpected,
      },
    };
  } catch {
    return null;
  }
}

type DealEditBase = NonNullable<Awaited<ReturnType<typeof getDealForEdit>>>;
export async function saveDeal(deal: Partial<Deal>, base?: DealEditBase): Promise<boolean> {
  if (deal.closingDate && !isClosingDateAllowed(deal.closingDate)) return false;
  try {
    const isHist = Boolean(
      deal.isHistorical ||
      deal.propertyId?.startsWith("hist-prop-") ||
      deal.customerId?.startsWith("hist-cust-")
    );
    const rawNotes = readDealMetadata(deal.notes).notes ?? "";
    const priceCurrency = normalizeCurrency(deal.priceCurrency) ?? normalizeCurrency(deal.currency);
    const commissionCurrency = normalizeCurrency(deal.commissionCurrency) ?? normalizeCurrency(deal.currency);
    const metadata = {
      financeRevision: deal.financeRevision,
      manualExchangeRate: deal.manualExchangeRate,
      isHistorical: isHist,
      reportDate: deal.reportDate,
      archiveDocumentName: deal.archiveDocumentName,
      exchangeRate: deal.exchangeRate,
      closingRates: deal.closingRates,
      priceCurrency,
      askingPriceCurrency: deal.askingPriceCurrency,
      commissionCurrency,
    };
    const encodeNotes = (fields: object) => "[HISTORICAL:" + JSON.stringify(fields) + "]" + (rawNotes ? "\n" + rawNotes : "");

    // Yalnızca Supabase PostgreSQL tablosunda tanımlı olan sütunları gönder
    const cleanPayload: Record<string, any> = {};
    for (const [key, val] of Object.entries(deal)) {
      if (SUPABASE_DEAL_COLUMNS.has(key)) {
        cleanPayload[key] = val;
      }
    }
    Object.assign(cleanPayload, { notes: encodeNotes(metadata), currency: commissionCurrency, priceCurrency, commissionCurrency });
    for (;;) {
      let write;
      if (base) {
        let update = supabase.from("deals").update(cleanPayload).eq("id", base.deal.id);
        const revision = base.deal.financeRevision ?? 0;
        if (revision > 0) {
          update = update.like("notes", revisionPrefix + revision + ",%");
        } else if (base.notesIsNull) {
          update = update.is("notes", null);
        } else {
          update = update.not("notes", "like", revisionPrefix + "%");
        }
        for (const [field, value] of Object.entries(base.columns)) {
          if (value !== undefined) update = value === null ? update.is(field, null) : update.eq(field, value);
        }
        write = update;
      } else {
        write = supabase.from("deals").insert(cleanPayload);
      }
      const { data, error } = await write.select("id,notes,currency,agreedPrice,commissionExpected,closingDate").single();
      if (!error) {
        const saved = readDealMetadata(data?.notes).metadata;
        return data?.id === deal.id && data.currency === commissionCurrency &&
          (data.closingDate || "") === (deal.closingDate || "") &&
          Number(data.agreedPrice) === Number(deal.agreedPrice) &&
          Number(data.commissionExpected) === Number(deal.commissionExpected) &&
          saved?.priceCurrency === priceCurrency &&
          saved?.commissionCurrency === commissionCurrency &&
          saved?.financeRevision === deal.financeRevision &&
          (saved?.manualExchangeRate ?? null) === (deal.manualExchangeRate ?? null);
      }
      const missing = error.code === "PGRST204" && error.message.match(/'([^']+)' column/)?.[1];
      if (!missing || !Object.prototype.hasOwnProperty.call(cleanPayload, missing) ||
          !(Object.prototype.hasOwnProperty.call(metadata, missing) || missing === "archiveDocumentUrl")) {
        console.warn("Supabase deals upsert error:", error.message);
        return false;
      }
      if (missing === "archiveDocumentUrl") {
        cleanPayload.notes = encodeNotes({ ...metadata, archiveDocumentUrl: deal.archiveDocumentUrl });
      }
      delete cleanPayload[missing];
    }
  } catch (err) {
    console.warn("Supabase deals save error:", err);
    return false;
  }
}

export async function deleteDealFromDb(id: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("deals").delete().eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

// ==========================================
// 6. KİRA SÖZLEŞMELERİ (RENTALS)
// ==========================================
export async function getRentals(): Promise<RentalContract[]> {
  try {
    const { data, error } = await supabase.from("rentals").select("*");

    if (error || !data) {
      return [];
    }
    return data.map((r: any) => {
      let isStamped = r.isStamped ?? false;
      let stampedAt = r.stampedAt ?? undefined;
      let paymentPeriod = r.paymentPeriod ?? "monthly";
      let hasDues = r.hasDues ?? false;
      let duesAmount = r.duesAmount ?? undefined;
      let duesCurrency = r.duesCurrency ?? undefined;
      let dealId = r.dealId ?? undefined;
      let notes = r.notes ?? "";

      if (notes && notes.includes("<!--RENTAL_META:")) {
        try {
          const match = notes.match(/<!--RENTAL_META:(.*?)-->/);
          if (match && match[1]) {
            const parsed = JSON.parse(match[1]);
            if (parsed.isStamped !== undefined) isStamped = parsed.isStamped;
            if (parsed.stampedAt !== undefined) stampedAt = parsed.stampedAt;
            if (parsed.paymentPeriod !== undefined) paymentPeriod = parsed.paymentPeriod;
            if (parsed.hasDues !== undefined) hasDues = parsed.hasDues;
            if (parsed.duesAmount !== undefined) duesAmount = parsed.duesAmount;
            if (parsed.duesCurrency !== undefined) duesCurrency = parsed.duesCurrency;
            if (parsed.dealId !== undefined) dealId = parsed.dealId;
          }
          notes = notes.replace(/<!--RENTAL_META:.*?-->/g, "").trim();
        } catch {}
      }

      return {
        ...r,
        isStamped,
        stampedAt,
        paymentPeriod,
        hasDues,
        duesAmount,
        duesCurrency,
        dealId,
        notes,
      } as RentalContract;
    });
  } catch {
    return [];
  }
}

export async function saveRental(rental: Partial<RentalContract>): Promise<boolean> {
  try {
    // 1. Önce doğrudan upsert dene
    const { error } = await supabase.from("rentals").upsert(rental).select("id").single();
    if (!error) return true;

    // 2. Eğer şema uyumsuzluğu varsa
    const safePayload: any = {
      id: rental.id,
      propertyId: rental.propertyId || null,
      propertyTitle: rental.propertyTitle || "Kira Sözleşmesi",
      region: rental.region || null,
      tenantCustomerId: rental.tenantCustomerId || null,
      tenantName: rental.tenantName || "Kiracı",
      tenantPhone: rental.tenantPhone || null,
      landlordCustomerId: rental.landlordCustomerId || null,
      landlordName: rental.landlordName || "Mal Sahibi",
      landlordPhone: rental.landlordPhone || null,
      monthlyRent: rental.monthlyRent || 0,
      currency: rental.currency || "GBP",
      dueDay: rental.dueDay || 5,
      contractStart: rental.contractStart || null,
      contractEnd: rental.contractEnd || null,
      depositAmount: rental.depositAmount || 0,
      active: rental.active !== false,
      notes: rental.notes || null,
      assignedToId: rental.assignedToId || null,
      assignedToName: rental.assignedToName || null,
      createdAt: rental.createdAt || new Date().toISOString(),
      payments: rental.payments || [],
    };

    if (rental.isStamped || rental.stampedAt || rental.paymentPeriod || rental.hasDues || rental.duesAmount || rental.dealId) {
      const meta = {
        isStamped: rental.isStamped,
        stampedAt: rental.stampedAt,
        paymentPeriod: rental.paymentPeriod,
        hasDues: rental.hasDues,
        duesAmount: rental.duesAmount,
        duesCurrency: rental.duesCurrency,
        dealId: rental.dealId,
      };
      const cleanNotes = (safePayload.notes || "").replace(/<!--RENTAL_META:.*?-->/g, "").trim();
      safePayload.notes = cleanNotes
        ? `${cleanNotes} <!--RENTAL_META:${JSON.stringify(meta)}-->`
        : `<!--RENTAL_META:${JSON.stringify(meta)}-->`;
    }

    const { error: safeError } = await supabase.from("rentals").upsert(safePayload).select("id").single();
    if (safeError) {
      console.error("Kritik: saveRental güvenli payload ile de başarısız oldu:", safeError);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Kritik: saveRental istisnası:", err);
    return false;
  }
}

export async function deleteRentalFromDb(id: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("rentals").delete().eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

// ==========================================
// 7. YETKİ SÖZLEŞMELERİ (MANDATES)
// ==========================================
export async function getMandates(): Promise<MandateContract[]> {
  try {
    const { data, error } = await supabase.from("mandates").select("*");

    if (error || !data) {
      return [];
    }
    return data as MandateContract[];
  } catch {
    return [];
  }
}

export async function saveMandate(mandate: Partial<MandateContract>): Promise<boolean> {
  try {
    const payload = {
      ...mandate,
      region: (mandate as any).region || "Girne",
      ownerName: mandate.ownerName || "Bilinmiyor",
      propertyType: (mandate as any).propertyType || "Daire",
      listingPrice: (mandate as any).listingPrice || 0,
      currency: mandate.currency || "GBP",
      status: mandate.status || "active",
      mandateType: mandate.mandateType || "exclusive",
      commissionRate: mandate.commissionRate ?? 5,
    };
    const { error } = await supabase.from("mandates").upsert(payload);
    return !error;
  } catch {
    return false;
  }
}

export async function deleteMandateFromDb(id: string): Promise<boolean> {
  try {
    const { error } = await supabase.from("mandates").delete().eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

// ==========================================
// 7. KULLANICILAR & KRİPTOLU KİMLİK DOĞRULAMA (USERS & AUTH)
// ==========================================
export async function getUsersFromSupabase(): Promise<User[]> {
  try {
    const { data, error } = await supabase
      .from("users")
      .select("*")
      .order("name", { ascending: true });

    if (error || !data || data.length === 0) {
      return initialUsers;
    }
    return data.map((d: any) => ({
      id: d.id,
      name: d.name,
      username: d.username,
      email: d.email || "",
      role: d.role || "AGENT",
      title: d.title || "",
      active: d.active !== false,
      mustChangePassword: d.mustChangePassword ?? d.must_change_password ?? true,
      passwordHash: d.passwordHash || d.password_hash || undefined,
      passwordSalt: d.passwordSalt || d.password_salt || undefined,
      phone: d.phone || "",
      avatarUrl: d.avatarUrl || d.avatar_url || "",
      commissionSplitRatio: d.commissionSplitRatio || 0.6,
      permissions: d.permissions || {
        scope: d.role === "ADMIN" ? "all" : "own",
        customers: true,
        properties: true,
        followups: true,
        pipeline: true,
        import: d.role === "ADMIN",
        finance: d.role === "ADMIN",
        rentals: d.role === "ADMIN",
        audit: d.role === "ADMIN",
      },
    })) as User[];
  } catch {
    return initialUsers;
  }
}

export async function saveUserCredentialsToSupabase(
  userId: string,
  passwordHash: string,
  passwordSalt: string
): Promise<{ success: boolean; error?: string }> {
  try {
    // Önce camelCase alanlarla dene
    const { error: err1 } = await supabase
      .from("users")
      .update({
        passwordHash,
        passwordSalt,
        mustChangePassword: false,
        updatedAt: new Date().toISOString(),
      })
      .eq("id", userId);

    if (err1) {
      // snake_case kolonlarıyla dene
      const { error: err2 } = await supabase
        .from("users")
        .update({
          password_hash: passwordHash,
          password_salt: passwordSalt,
          must_change_password: false,
        })
        .eq("id", userId);

      if (err2) {
        // Eğer must_change_password kolonu henüz eklenmemişse yalnızca hash & salt kaydetmeyi dene
        const { error: err3 } = await supabase
          .from("users")
          .update({
            password_hash: passwordHash,
            password_salt: passwordSalt,
          })
          .eq("id", userId);

        if (err3) {
          const { error: err4 } = await supabase
            .from("users")
            .update({
              passwordHash,
              passwordSalt,
            })
            .eq("id", userId);

          if (err4) {
            console.warn("Supabase kullanıcı şifre hash kaydı uyarısı (SQL şeması güncellenmeli):", err2.message);
            return { success: false, error: err2.message };
          }
        }
      }
    }
    return { success: true };
  } catch (err: any) {
    console.warn("Supabase bağlantı hatası:", err);
    return { success: false, error: err?.message };
  }
}

export async function upsertUserToSupabase(user: User): Promise<boolean> {
  try {
    const { error } = await supabase.from("users").upsert(user);
    return !error;
  } catch {
    return false;
  }
}

export async function saveUserNotificationRulesToSupabase(
  userId: string,
  rules: Record<string, boolean>
): Promise<boolean> {
  try {
    const { data: user, error: readError } = await supabase
      .from("users")
      .select("permissions")
      .eq("id", userId)
      .maybeSingle();

    if (readError || !user) return false;
    const existingPerms = user.permissions ?? {};
    const updatedPerms = { ...existingPerms, notificationRules: rules };

    const { error } = await supabase
      .from("users")
      .update({ permissions: updatedPerms })
      .eq("id", userId)
      .select("id")
      .single();

    return !error;
  } catch {
    return false;
  }
}

// ==========================================
// 8. REALTIME WEBSOCKET DİNLEYİCİSİ (SENKRONİZASYON)
// ==========================================
export function setupRealtimeSync(
  onDatabaseChange: (payload: { table: string; eventType: string; newRecord: any; oldRecord?: any }) => void
) {
  try {
    const channel = supabase
      .channel("trustline-crm-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public" },
        (payload) => {
          onDatabaseChange({
            table: payload.table,
            eventType: payload.eventType,
            newRecord: payload.new,
            oldRecord: payload.old,
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  } catch {
    return () => {};
  }
}

// ==========================================
// 9. BULUT VERİ EŞİTLEME (SEED MOCK TO SUPABASE)
// ==========================================
export async function seedAllDataToSupabase(data: {
  customers: Customer[];
  properties: Property[];
  deals: Deal[];
  rentals: RentalContract[];
  mandates: MandateContract[];
  followUps?: FollowUp[];
  users?: User[];
}): Promise<{ success: boolean; message: string }> {
  if (data.deals.some((deal) => deal.closingDate && !isClosingDateAllowed(deal.closingDate))) {
    return { success: false, message: "Geçersiz veya ileri tarihli işlem kapanışı Supabase’e aktarılamaz." };
  }

  try {
    let insertedCounts = 0;
    const errors: string[] = [];

    if (data.users && data.users.length > 0) {
      const { error: userErr } = await supabase.from("users").upsert(data.users);
      if (userErr) errors.push(`users: ${userErr.message}`);
      else insertedCounts += data.users.length;
    }

    if (data.customers.length > 0) {
      const { error: custErr } = await supabase.from("customers").upsert(data.customers);
      if (custErr) errors.push(`customers: ${custErr.message}`);
      else insertedCounts += data.customers.length;
    }

    if (data.properties.length > 0) {
      const { error: propErr } = await supabase.from("properties").upsert(data.properties);
      if (propErr) errors.push(`properties: ${propErr.message}`);
      else insertedCounts += data.properties.length;
    }

    if (data.deals.length > 0) {
      const cleanDeals = data.deals.map((deal) => {
        const isHist = Boolean(deal.isHistorical);
        let payloadNotes = deal.notes || "";
        if ((isHist || deal.closingRates || deal.exchangeRate || deal.financeRevision) && !payloadNotes.startsWith("[HISTORICAL:")) {
          const meta = {
            financeRevision: deal.financeRevision,
            manualExchangeRate: deal.manualExchangeRate,
            isHistorical: isHist,
            reportDate: deal.reportDate,
            archiveDocumentName: deal.archiveDocumentName,
            exchangeRate: deal.exchangeRate,
            closingRates: deal.closingRates,
          };
          payloadNotes = `[HISTORICAL:${JSON.stringify(meta)}]` + (deal.notes ? `\n${deal.notes}` : "");
        }
        const clean: Record<string, any> = {};
        for (const [key, val] of Object.entries(deal)) {
          if (SUPABASE_DEAL_COLUMNS.has(key)) clean[key] = val;
        }
        if (isHist || deal.closingRates || deal.exchangeRate || deal.financeRevision) clean.notes = payloadNotes;
        return clean;
      });
      const { error: dealErr } = await supabase.from("deals").upsert(cleanDeals);
      if (dealErr) errors.push(`deals: ${dealErr.message}`);
      else insertedCounts += data.deals.length;
    }

    if (data.rentals.length > 0) {
      const { error: rentErr } = await supabase.from("rentals").upsert(data.rentals);
      if (rentErr) errors.push(`rentals: ${rentErr.message}`);
      else insertedCounts += data.rentals.length;
    }

    if (data.mandates.length > 0) {
      const { error: mandErr } = await supabase.from("mandates").upsert(data.mandates);
      if (mandErr) errors.push(`mandates: ${mandErr.message}`);
      else insertedCounts += data.mandates.length;
    }

    if (data.followUps && data.followUps.length > 0) {
      const { error: followErr } = await supabase.from("follow_ups").upsert(data.followUps.map(encodeFollowUp));
      if (followErr) errors.push(`follow_ups: ${followErr.message}`);
      else insertedCounts += data.followUps.length;
    }

    if (errors.length > 0) {
      return {
        success: false,
        message: `Kayıt uyarısı: Bazı tablolar aktarılamadı (${errors[0]}). Lütfen SQL Editor'de şemanın güncel olduğundan emin olun.`,
      };
    }

    return {
      success: true,
      message: `Tüm CRM verileri başarıyla Supabase bulut veritabanına aktarıldı (${insertedCounts} kayıt işlendi).`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Aktarım hatası: ${err?.message || "Bilinmeyen hata"}`,
    };
  }
}
