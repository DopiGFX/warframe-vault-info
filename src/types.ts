export interface PrimeVaultInfoEntry {
  uniqueName: string;
  name: string;
  vaulted: boolean;
  vaultDate?: string;
}
/** The fields we use from an item in WFCD/warframe-items' data/json files. */
export interface WarframeItem {
  uniqueName: string;
  name: string;
}
