import { NextResponse } from "next/server";
import type { ExchangeRates } from "@/lib/currency";

const dailyUrl = "https://www.kktcmerkezbankasi.org/kur/gunluk.xml";
const archiveUrl = "https://www.kktcmerkezbankasi.org/veriler/doviz_kurlari/kur_sorgulama";

function parseRates(xml: string, date: string) {
  const period = xml.match(/<Gecerli_Tarih_Araligi>([^<]+)<\/Gecerli_Tarih_Araligi>/)?.[1];
  const dates = period?.match(/\d{2}\/\d{2}\/\d{4}/g)?.map((value) => value.split("/").reverse().join("-"));
  if (!dates?.length || date < dates[0] || date > dates[dates.length - 1]) return null;

  const values: Partial<ExchangeRates> = {};
  for (const [row] of xml.matchAll(/<Resmi_Kur>[\s\S]*?<\/Resmi_Kur>/g)) {
    const symbol = row.match(/<Sembol>([^<]+)<\/Sembol>/)?.[1];
    if (symbol !== "GBP" && symbol !== "EUR" && symbol !== "USD") continue;
    const units = Number(row.match(/<Birim>([^<]+)<\/Birim>/)?.[1]);
    const selling = Number(row.match(/<Doviz_Satis>([^<]+)<\/Doviz_Satis>/)?.[1]);
    if (units > 0 && selling > 0 && Number.isFinite(selling / units)) values[symbol] = selling / units;
  }
  if (!values.GBP || !values.USD || !values.EUR) return null;
  return { TRY: 1, GBP: values.GBP, USD: values.USD, EUR: values.EUR } satisfies ExchangeRates;
}

export async function GET(request: Request) {
  const date = new URL(request.url).searchParams.get("date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: "Geçersiz kapanış tarihi." }, { status: 400 });
  }

  try {
    const options = { cache: "no-store", signal: AbortSignal.timeout(8000) } as const;
    const daily = await fetch(dailyUrl, options).catch(() => null);
    let rates = daily?.ok ? parseRates(await daily.text(), date) : null;
    if (!rates) {
      const archive = await fetch(archiveUrl, options);
      const html = archive.ok ? await archive.text() : "";
      const formBuildId = html.match(/name="form_build_id" value="([^"]+)"/)?.[1];
      if (formBuildId) {
        const response = await fetch(archiveUrl, {
          ...options,
          method: "POST",
          body: new URLSearchParams({
            form_build_id: formBuildId,
            form_id: "tarih_kur_sorgulama_form",
            kur_tarih: date,
            op: "XML/HTML İndir",
          }),
        });
        if (response.ok) rates = parseRates(await response.text(), date);
      }
    }
    if (rates) return NextResponse.json({ rates });
  } catch {
    // A closure without an official rate must remain unsaved.
  }

  return NextResponse.json({ error: "Bu tarih için resmi KKTCMB kuru alınamadı." }, { status: 502 });
}
