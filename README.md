# warframe-vault-info
📁 Get Warframe's Prime Vault information

## How it works
The script downloads the [Prime Vault page of the Warframe Wiki](https://wiki.warframe.com/w/Prime_Vault) and parses
its four tables (*Vaulted Items*, *Formerly Vaulted*, *Not Yet Vaulted*, *Never Vaulted*). Each item name is mapped to
its `uniqueName` using the item data from [WFCD/warframe-items](https://github.com/WFCD/warframe-items/tree/master/data/json),
loaded directly from the repository's `master` branch on every run.

- `data/vaultstate.json`: the result, one entry per Prime item (`uniqueName`, `name`, `vaulted` and `vaultDate` if known).
  Items in *Vaulted Items* and *Formerly Vaulted* are marked as vaulted.
- `data/hash.json`: SHA-256 hash of the last fully processed wiki page. If the page hasn't changed, the script exits early.

### GitHub Action
The `Regression` workflow runs twice a day (11:55 and 23:55 UTC), on every push to `main`, and can be started manually
(`gh workflow run Regression` or *Run workflow* in the Actions tab). It commits `data/` if something changed.

### New Prime releases
New Primes can appear on the wiki before they are in WFCD/warframe-items. For this reason:

- Up to 5 items that can't be mapped are skipped and reported as a warning on the workflow run.
  In that case the page hash is **not** stored, so later runs retry until WFCD/warframe-items has the new items.
- More than 5 unmappable items fail the run, since that more likely means the wiki layout changed and parsing broke.


## How to run
1. Install Deno https://docs.deno.com/runtime/getting_started/installation/
2. Open project and install dependencies
   ```bash
   deno i
   ```
3. Running the script
  - Running once: 
    ```bash
    deno run fetch
    ```
  - Running on file change: 
    ```bash
    deno run dev
    ```