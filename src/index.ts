
import { DOMParser, Element } from "@b-fuze/deno-dom";
import { encodeHex } from "@std/encoding/hex";
import { PrimeVaultInfoEntry, WarframeItem } from "./types.ts";

const wikiaVaultURL = "https://wiki.warframe.com/w/Prime_Vault";
const wikiaVaultPage = await fetch(wikiaVaultURL).then((res) => res.text());
const wikiaVaultHash = encodeHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(wikiaVaultPage)));
const oldHash = JSON.parse(Deno.readTextFileSync("data/hash.json")).hash;
console.info("[prime-vault parser] Downloaded Prime Vault page.", { url: wikiaVaultURL, hash: wikiaVaultHash });
if (wikiaVaultHash === oldHash) {
  console.info("[prime-vault parser] Wikia vault page has not changed since the last run. No need to update the vault state.");
  Deno.exit(0);
}
const wikiaVaultDocument = new DOMParser().parseFromString(wikiaVaultPage, "text/html");

// The vault tables live in a tabber ("The Vault" section). Each tab is a `div.tabbertab` with a stable `data-title`,
// whereas the tabber's id is a generated hash, so we look the tables up by tab title.
function findVaultTable(tabTitle: string) {
  const table = wikiaVaultDocument?.querySelector(`.tabbertab[data-title="${tabTitle}"] table`);
  if (!table) {
    const availableTabs = Array.from(wikiaVaultDocument?.querySelectorAll(".tabbertab[data-title]") ?? [])
      .map((tab) => (tab as Element).getAttribute("data-title"));
    console.error(`[prime-vault parser] Could not find the "${tabTitle}" table.`, { availableTabs });
    throw new Error(`Could not find the "${tabTitle}" table containing vault items.`);
  }
  return table;
}

const vaultedItems = findVaultTable("Vaulted Items");
const formerlyVaulted = findVaultTable("Formerly Vaulted");
const notYetVaulted = findVaultTable("Not Yet Vaulted");
const neverVaulted = findVaultTable("Never Vaulted");

const unmappedEntries: Omit<PrimeVaultInfoEntry, "uniqueName">[] = [];

type TableCategory = "vaulted" | "formerly vaulted" | "not yet vaulted" | "never vaulted";

function summarizeCellText(text: string | null | undefined) {
  return text?.replace(/\s+/g, " ").trim() || "<empty>";
}

function failUnparsableRow(category: TableCategory, reason: string, row: Element): never {
  const rowText = summarizeCellText(row.textContent);
  const rowHtml = summarizeCellText(row.outerHTML);
  console.error(`[prime-vault parser] Failed to parse ${category} row: ${reason}.`, { text: rowText, html: rowHtml });
  throw new Error(`Failed to parse ${category} row: ${reason}.`);
}

function extractItemName(row: Element, category: TableCategory) {
  // For some reason, the first row of each table contains the column headers
  if (row.querySelector("th")) {
    return;
  }

  const firstCell = row.querySelector("td:first-child");
  if (!firstCell) {
    failUnparsableRow(category, "missing first cell", row);
  }

  // Normally the cell is a tooltip span whose data-param-name holds the canonical item name.
  // If the wiki's tooltip template fails (e.g. for brand-new items), the cell instead contains an error like
  // `<a href="/w/Module:Tooltips">Tooltip</a> error: "<a href="/w/Rauta_Prime">Rauta Prime</a>" wasn't found in …`,
  // so links into the wiki's Module: namespace must be skipped. The first <a> is often just the icon image without text.
  const linkNames = Array.from(firstCell.querySelectorAll("a"))
    .filter((a) => !a.getAttribute("href")?.startsWith("/w/Module:"))
    .map((a) => a.textContent?.trim())
    .filter((text) => !!text);
  // The wiki uses &nbsp; between words, which must be normalized to a regular space to match the items database.
  const name = (firstCell.querySelector("span[data-param-name]")?.getAttribute("data-param-name")?.trim()
    || linkNames[0]
    || firstCell.textContent?.trim()
    || "").replace(/\s+/g, " ");

  if (!name) {
    failUnparsableRow(category, "missing item name", row);
  }

  return name;
}

function extractVaultedItems(row: Element, category: TableCategory) {
  const name = extractItemName(row, category);
  if (!name) {
    return;
  }

  const vaultDate = row.querySelector("td:nth-child(2)")?.textContent?.trim();
  if (!vaultDate) {
    failUnparsableRow(category, `missing vault date for ${name}`, row);
  }

  unmappedEntries.push({ name, vaulted: true, vaultDate });
}

function extractNotVaultedItems(row: Element, category: TableCategory) {
  const name = extractItemName(row, category);
  if (!name) {
    return;
  }

  unmappedEntries.push({ name, vaulted: false });
}

// We want this items to be listed as vaulted, but they are not listed on the wiki page
unmappedEntries.push({ name: "Excalibur Prime", vaulted: true });
unmappedEntries.push({ name: "Lato Prime", vaulted: true });
unmappedEntries.push({ name: "Skana Prime", vaulted: true });

vaultedItems.querySelectorAll("tbody > tr").forEach((row) => extractVaultedItems(row, "vaulted"));
formerlyVaulted.querySelectorAll("tbody > tr").forEach((row) => extractVaultedItems(row, "formerly vaulted"));
notYetVaulted.querySelectorAll("tbody > tr").forEach((row) => extractNotVaultedItems(row, "not yet vaulted"));
neverVaulted.querySelectorAll("tbody > tr").forEach((row) => extractNotVaultedItems(row, "never vaulted"));
console.info("[prime-vault parser] Parsed vault rows.", {
  vaulted: vaultedItems.querySelectorAll("tbody > tr").length,
  formerlyVaulted: formerlyVaulted.querySelectorAll("tbody > tr").length,
  notYetVaulted: notYetVaulted.querySelectorAll("tbody > tr").length,
  neverVaulted: neverVaulted.querySelectorAll("tbody > tr").length,
  parsedEntries: unmappedEntries.length,
});

// Item data comes straight from the WFCD/warframe-items repository. Its master branch gets new items earlier than the
// published npm package, and loading JSON this way runs no third-party code.
const itemsBaseURL = "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json";
// Categories that can contain Prime items listed on the vault page (Skins.json holds e.g. the Kavasa Prime Kubrow Collar).
const itemCategories = [
  "Warframes", "Primary", "Secondary", "Melee",
  "Archwing", "Arch-Gun", "Arch-Melee",
  "Sentinels", "SentinelWeapons", "Pets", "Skins",
];

async function loadItemCategory(category: string): Promise<WarframeItem[]> {
  const url = `${itemsBaseURL}/${category}.json`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`);
  }
  const data: unknown = await res.json();
  if (!Array.isArray(data)) {
    throw new Error(`Unexpected data in ${url}: expected an array of items.`);
  }
  return data.filter((item): item is WarframeItem => typeof item?.name === "string" && typeof item?.uniqueName === "string");
}

const allItems = (await Promise.all(itemCategories.map(loadItemCategory))).flat();
const primes = allItems.filter((item) => item.name.includes("Prime"));
console.info("[prime-vault parser] Loaded item data from WFCD/warframe-items.", { items: allItems.length, primes: primes.length });
const primesByName = new Map(primes.map((item) => [item.name, item]));
// New Primes can show up on the wiki before WFCD/warframe-items contains them. A few unmappable names are therefore
// expected right after a Prime release and are skipped with a warning. Many unmappable names more likely mean that
// the parsing broke, so the run fails instead of publishing an incomplete vault state.
const MAX_SKIPPED_ENTRIES = 5;
const missingEntries = unmappedEntries.filter((entry) => !primesByName.has(entry.name));
const missingNames = missingEntries.map((entry) => entry.name);
if (missingEntries.length > MAX_SKIPPED_ENTRIES) {
  console.error("[prime-vault parser] Failed to map parsed names to WFCD/warframe-items Prime inventory.", {
    totalParsed: unmappedEntries.length,
    totalPrimesInDatabase: primes.length,
    missingNames,
  });
  throw new Error(`Could not map ${missingEntries.length} parsed item(s) to the items database (limit: ${MAX_SKIPPED_ENTRIES}).`);
}
if (missingEntries.length > 0) {
  // GitHub Actions workflow command: shows up as a warning annotation on the run.
  console.log(`::warning title=Unmapped Prime items::Skipped ${missingEntries.length} item(s) not (yet) in WFCD/warframe-items: ${missingNames.join(", ")}`);
  console.warn("[prime-vault parser] Skipping items missing from WFCD/warframe-items.", { missingNames });
}

const mappedEntries: PrimeVaultInfoEntry[] = unmappedEntries.flatMap((entry) => {
  const item = primesByName.get(entry.name);
  return item ? [{ uniqueName: item.uniqueName, ...entry }] : [];
});

await Deno.writeTextFile("data/vaultstate.json", JSON.stringify(mappedEntries));
// Only remember the page hash once every entry could be mapped. Otherwise the next run would exit early on an unchanged
// page and the skipped items would never be added after WFCD/warframe-items catches up.
if (missingEntries.length === 0) {
  await Deno.writeTextFile("data/hash.json", JSON.stringify({ hash: wikiaVaultHash }));
} else {
  console.info("[prime-vault parser] Not updating the page hash so skipped items are retried on the next run.");
}
