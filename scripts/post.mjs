// Daily poster for Humanizer Editor social accounts.
// Posts today's item from schedule.json to every platform that has credentials,
// and opens a GitHub issue (= email to the repo owner) with copy-paste captions for the rest.
//
// Env (all optional; a platform without its secrets falls back to the reminder):
//   FB_PAGE_ID, FB_PAGE_TOKEN          Facebook Page + a long-lived Page access token
//   IG_USER_ID                         Instagram professional account id (uses FB_PAGE_TOKEN)
//   X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET   X (Twitter) user-context keys
//   MEDIA_BASE                         public base URL of this repo's files (GitHub Pages)
//   GITHUB_TOKEN, GITHUB_REPOSITORY    provided by Actions, used for the reminder issue
//   POST_DATE=YYYY-MM-DD               override "today" (for testing)   DRY_RUN=1  print only
import fs from "node:fs";
import crypto from "node:crypto";

const env = process.env;
const DRY = env.DRY_RUN === "1";
const GRAPH = "https://graph.facebook.com/v21.0";
const today = env.POST_DATE || new Date().toISOString().slice(0, 10);
const schedule = JSON.parse(fs.readFileSync(new URL("../schedule.json", import.meta.url)));
const item = schedule.find((s) => s.date === today);
if (!item) { console.log(`Nothing scheduled for ${today}.`); process.exit(0); }

const mediaUrl = `${(env.MEDIA_BASE || "").replace(/\/$/, "")}/${item.file}`;
const isReel = item.type === "reel";
const done = {}, failed = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function graph(path, params, method = "POST") {
  const url = `${GRAPH}/${path}`;
  const body = new URLSearchParams({ ...params, access_token: env.FB_PAGE_TOKEN });
  const res = method === "GET" ? await fetch(`${url}?${body}`) : await fetch(url, { method, body });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(`${path}: ${JSON.stringify(json.error || json).slice(0, 300)}`);
  return json;
}

async function facebook() {
  if (isReel) {
    const r = await graph(`${env.FB_PAGE_ID}/videos`, { file_url: mediaUrl, description: item.facebook });
    return `video ${r.id}`;
  }
  const r = await graph(`${env.FB_PAGE_ID}/photos`, { url: mediaUrl, caption: item.facebook });
  return `photo ${r.post_id || r.id}`;
}

async function instagram() {
  const params = isReel
    ? { media_type: "REELS", video_url: mediaUrl, caption: item.instagram, share_to_feed: "true" }
    : { image_url: mediaUrl, caption: item.instagram };
  const c = await graph(`${env.IG_USER_ID}/media`, params);
  for (let i = 0; i < 60; i++) {                       // videos are processed asynchronously
    const s = await graph(c.id, { fields: "status_code" }, "GET");
    if (s.status_code === "FINISHED") break;
    if (s.status_code === "ERROR") throw new Error(`container ${c.id} failed`);
    await sleep(10000);
  }
  const p = await graph(`${env.IG_USER_ID}/media_publish`, { creation_id: c.id });
  return `media ${p.id}`;
}

// --- X (OAuth 1.0a user context) ---
const pct = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
function oauthHeader(method, url, params = {}) {
  const o = { oauth_consumer_key: env.X_API_KEY, oauth_nonce: crypto.randomBytes(16).toString("hex"), oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(), oauth_token: env.X_ACCESS_TOKEN, oauth_version: "1.0" };
  const all = { ...params, ...o };
  const base = [method, pct(url), pct(Object.keys(all).sort().map((k) => `${pct(k)}=${pct(all[k])}`).join("&"))].join("&");
  o.oauth_signature = crypto.createHmac("sha1", `${pct(env.X_API_SECRET)}&${pct(env.X_ACCESS_SECRET)}`).update(base).digest("base64");
  return "OAuth " + Object.keys(o).map((k) => `${pct(k)}="${pct(o[k])}"`).join(", ");
}
async function xUpload(buf, mime) {
  const U = "https://upload.twitter.com/1.1/media/upload.json";
  const form = async (fields, file) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    if (file) fd.append("media", new Blob([file]));
    const signParams = file ? {} : fields;               // multipart bodies are not signed
    const r = await fetch(U, { method: "POST", headers: { Authorization: oauthHeader("POST", U, signParams) }, body: fd });
    const t = await r.text(); if (!r.ok) throw new Error(`X upload ${r.status}: ${t.slice(0, 200)}`); return t ? JSON.parse(t) : {};
  };
  const init = await form({ command: "INIT", total_bytes: String(buf.length), media_type: mime, media_category: mime.startsWith("video") ? "tweet_video" : "tweet_image" });
  const id = init.media_id_string;
  for (let i = 0, seg = 0; i < buf.length; i += 4 * 1024 * 1024, seg++) await form({ command: "APPEND", media_id: id, segment_index: String(seg) }, buf.subarray(i, i + 4 * 1024 * 1024));
  let fin = await form({ command: "FINALIZE", media_id: id });
  while (fin.processing_info && ["pending", "in_progress"].includes(fin.processing_info.state)) {
    await sleep((fin.processing_info.check_after_secs || 5) * 1000);
    const r = await fetch(`${U}?command=STATUS&media_id=${id}`, { headers: { Authorization: oauthHeader("GET", U, { command: "STATUS", media_id: id }) } });
    fin = await r.json();
  }
  if (fin.processing_info?.state === "failed") throw new Error("X media processing failed");
  return id;
}
async function x() {
  const buf = fs.readFileSync(new URL(`../${item.file}`, import.meta.url));
  const mediaId = await xUpload(buf, isReel ? "video/mp4" : "image/jpeg");
  const U = "https://api.x.com/2/tweets";
  const r = await fetch(U, { method: "POST", headers: { Authorization: oauthHeader("POST", U), "content-type": "application/json" },
    body: JSON.stringify({ text: item.x, media: { media_ids: [mediaId] } }) });
  const j = await r.json(); if (!r.ok) throw new Error(`X post ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return `tweet ${j.data?.id}`;
}

const platforms = {
  facebook: { ready: env.FB_PAGE_ID && env.FB_PAGE_TOKEN && env.MEDIA_BASE, run: facebook },
  instagram: { ready: env.IG_USER_ID && env.FB_PAGE_TOKEN && env.MEDIA_BASE, run: instagram },
  x: { ready: env.X_API_KEY && env.X_API_SECRET && env.X_ACCESS_TOKEN && env.X_ACCESS_SECRET, run: x },
};

console.log(`${today}: ${item.type} ${item.file}`);
for (const [name, p] of Object.entries(platforms)) {
  if (!p.ready) continue;
  if (DRY) { done[name] = "dry run"; continue; }
  try { done[name] = await p.run(); console.log(`✓ ${name}: ${done[name]}`); }
  catch (e) { failed[name] = e.message; console.log(`✗ ${name}: ${e.message}`); }
}

// Reminder issue: every platform that was not posted automatically.
const manual = ["instagram", "facebook", "x", "linkedin", ...(isReel ? ["youtube"] : [])].filter((n) => !done[n]);
const fileUrl = `https://github.com/${env.GITHUB_REPOSITORY}/raw/main/${item.file}`;
const block = (title, text) => `### ${title}\n\`\`\`\n${text}\n\`\`\`\n`;
let body = `${env.OWNER ? "@" + env.OWNER + " " : ""}**Today's ${isReel ? "reel" : "post"}:** [${item.file.split("/").pop()}](${fileUrl}) (download, then upload)\n\n`;
if (Object.keys(done).length) body += `Posted automatically: ${Object.entries(done).map(([k, v]) => `${k} (${v})`).join(", ")}\n\n`;
if (Object.keys(failed).length) body += `⚠️ Failed, please post by hand: ${Object.entries(failed).map(([k, v]) => `**${k}**: ${v}`).join("; ")}\n\n`;
for (const n of manual) {
  if (n === "youtube") body += block("YouTube Shorts – title", item.youtube_title) + block("YouTube Shorts – description", item.youtube_description);
  else body += block(n[0].toUpperCase() + n.slice(1), item[n]);
}
const title = `Post today (${today}): ${manual.length ? manual.join(", ") : "all done ✓"}`;
if (DRY || !env.GITHUB_TOKEN) { console.log(`\n--- reminder ---\n${title}\n\n${body}`); process.exit(Object.keys(failed).length ? 1 : 0); }
const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/issues`, {
  method: "POST", headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
  body: JSON.stringify({ title, body, labels: ["daily-post"] }),
});
console.log(`reminder issue: ${r.status}`);
process.exit(Object.keys(failed).length ? 1 : 0);
