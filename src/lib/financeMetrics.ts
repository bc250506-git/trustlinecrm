import { resolveDealCurrencies } from "./formatters";
import { Deal, User, isOfficeSystemAccount, isVolkanDeal, isVolkanUser } from "./types";

export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function getDealDate(deal: Deal): Date {
  for (const raw of [deal.closingDate, deal.reportDate, deal.createdAt, deal.paymentDue]) {
    if (raw && Number.isFinite(Date.parse(raw))) return new Date(raw);
  }
  return new Date(NaN);
}

export function financeDate(date = new Date()): string {
  return date.toLocaleDateString("sv-SE", { timeZone: "Asia/Nicosia" });
}

export function isClosingDateAllowed(value: string, today = financeDate()): boolean {
  const date = value.split("T")[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) return false;
  return new Date(date).toISOString().slice(0, 10) === date && date <= today;
}

export function isDealInPeriod(deal: Deal, months: number | null, monthKey: string | null, now = new Date()): boolean {
  if (!monthKey && months === null) return true;
  const date = getDealDate(deal);
  if (!Number.isFinite(date.getTime())) return false;
  const day = financeDate(date);
  if (monthKey) return day.slice(0, 7) === monthKey;

  const today = financeDate(now);
  const [year, month, dayOfMonth] = today.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - months!, 0)).getUTCDate();
  const start = new Date(Date.UTC(year, month - 1 - months!, Math.min(dayOfMonth, lastDay))).toISOString().slice(0, 10);
  return day > start && day <= today;
}

function normalizeName(name?: string): string {
  return (name ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").trim().replace(/\s+/g, " ");
}

export function getDealAdvisors(deal: Deal, users: User[]) {
  const match = (id?: string, name?: string) => {
    const byId = users.find((user) => user.id === id);
    if (byId) return byId;
    const normalized = normalizeName(name);
    if (!normalized) return undefined;
    const byName = users.filter((user) => normalizeName(user.name) === normalized);
    return byName.length === 1 ? byName[0] : undefined;
  };
  const author = match(deal.createdById, deal.createdByName);
  const primary = isOfficeSystemAccount(author ?? { id: deal.createdById, name: deal.createdByName })
    ? users.find(isVolkanUser)
    : author;
  const secondary = deal.sharingType === "internal" ? match(deal.partnerAdvisorId, deal.partnerAdvisorName) : undefined;
  return { primary, secondary: isOfficeSystemAccount(secondary) ? undefined : secondary };
}

export function getCommissionShares(deal: Deal) {
  const amounts = resolveDealCurrencies(deal);
  const { commission, commGbp, commissionToGbp } = amounts;
  const broker = isVolkanDeal(deal);
  const internal = deal.sharingType === "internal";
  const external = deal.sharingType === "external";
  const advisorPortfolio = deal.portfolioOrigin === "advisor";
  const defaultPartner = external ? 50 : internal ? 25 : 0;
  const defaultOffice = broker ? 0
    : external ? (advisorPortfolio ? 20 : 25)
    : internal ? (advisorPortfolio ? 45 : 50)
    : advisorPortfolio ? 40 : 50;
  const ratesValid = [deal.advisorShareRate, deal.officeShareRate, deal.partnerShareRate]
    .every((rate) => rate != null && Number.isFinite(rate) && rate >= 0);
  const useSavedRates = !broker && ratesValid &&
    roundMoney(deal.advisorShareRate! + deal.officeShareRate! + deal.partnerShareRate!) === 100 &&
    (internal || external || deal.partnerShareRate === 0);
  const partRate = useSavedRates ? deal.partnerShareRate! : defaultPartner;
  const offRate = useSavedRates ? deal.officeShareRate! : defaultOffice;
  const advRate = 100 - partRate - offRate;

  const [savedAdvisor, savedOffice, savedPartner] = [deal.advisorShareAmount, deal.officeShareAmount, deal.partnerShareAmount];
  const useSavedAmounts = !broker && savedAdvisor != null && savedOffice != null && savedPartner != null &&
    [savedAdvisor, savedOffice, savedPartner].every((amount) => Number.isFinite(amount) && amount >= 0) &&
    roundMoney(savedAdvisor + savedOffice + savedPartner) === roundMoney(commission) &&
    (internal || external || savedPartner === 0);
  const partShare = useSavedAmounts ? savedPartner : roundMoney(commission * partRate / 100);
  const offShare = useSavedAmounts ? savedOffice : roundMoney(commission * offRate / 100);
  const advShare = roundMoney(commission - offShare - partShare);
  const offShareGbp = commissionToGbp(offShare);
  const partShareGbp = commissionToGbp(partShare);
  const advShareGbp = roundMoney(commGbp - offShareGbp - partShareGbp);

  return { ...amounts, advRate, offRate, partRate, advShare, offShare, partShare, advShareGbp, offShareGbp, partShareGbp };
}

export function getAdvisorDealMetrics(deal: Deal, users: User[], advisorId?: string) {
  const shares = getCommissionShares(deal);
  const { primary, secondary } = getDealAdvisors(deal, users);
  const partnerGbp = deal.sharingType === "external" ? shares.partShareGbp : 0;
  if (!advisorId) return {
    ...shares,
    volumeGbp: shares.priceGbp,
    productionGbp: shares.commGbp,
    advisorGbp: roundMoney(shares.advShareGbp + (deal.sharingType === "internal" ? shares.partShareGbp : 0)),
    officeGbp: shares.offShareGbp,
    partnerGbp,
  };

  const split = primary && secondary && primary.id !== secondary.id;
  const secondaryOnly = secondary?.id === advisorId && primary?.id !== advisorId;
  const bothRoles = primary?.id === advisorId && secondary?.id === advisorId;
  const splitMoney = (total: number) => {
    if (!split) return total;
    const primaryShare = roundMoney(total / 2);
    return secondaryOnly ? roundMoney(total - primaryShare) : primaryShare;
  };
  const primaryOfficeGbp = split
    ? Math.max(0, Math.min(shares.offShareGbp, roundMoney(roundMoney(shares.commGbp / 2) - shares.advShareGbp)))
    : shares.offShareGbp;

  return {
    ...shares,
    volumeGbp: splitMoney(shares.priceGbp),
    productionGbp: secondaryOnly ? 0 : shares.commGbp,
    advisorGbp: secondaryOnly ? shares.partShareGbp : roundMoney(shares.advShareGbp + (bothRoles ? shares.partShareGbp : 0)),
    officeGbp: secondaryOnly && split ? roundMoney(shares.offShareGbp - primaryOfficeGbp) : primaryOfficeGbp,
    partnerGbp: secondaryOnly ? 0 : partnerGbp,
  };
}
