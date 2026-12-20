# The online service

This lets people join a map from their own screen, and saves maps so you can come back to them. It runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) and fits in the free plan for small teams.

The page still works without it. Notes then stay in one browser and nobody can join.

## Switch it on

1. In Cloudflare, open **Workers & Pages** and select **Create application**.
2. Select **GitHub** and choose this repository.
3. Set the project name to `empathy-map`.
4. Open **Advanced settings** and set the path (also called the root directory) to `service`. Leave the build command empty.
5. Select **Save and Deploy**.

Cloudflare updates the service each time this folder changes on GitHub.

If you copy this project, change two things:

- `ALLOWED` in `wrangler.jsonc`: the address of your page
- `<meta name="service">` in `index.html`: the address of your service

## What it stores

- Each map has its own small database, stored in the EU.
- A map is deleted 30 days after its last change, or when the person leading deletes it.
- Guests can only add, change or delete their own notes.
- The service checks the key in the leader's private link. It only stores a scrambled version of it.
- It limits how often one address can guess codes. It counts tries in memory and doesn't save the address.

Whoever owns the Cloudflare account could read stored notes. Don't put names or private details about real people on a map.

## Test it

```
npm install
npx wrangler dev --port 8799 --var LOCAL:1 --var ALLOWED:https://t.test
npm test
```
