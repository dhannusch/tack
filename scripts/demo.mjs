// Fills a running Tack with a demo board, for screenshots and for trying the interface.
// Usage: node scripts/demo.mjs <url> <key>   (locally: node scripts/demo.mjs http://127.0.0.1:8787 <key from .dev.vars>)
const [base, key] = process.argv.slice(2);
if (!base || !key) {
  console.error("Usage: node scripts/demo.mjs <url> <key>");
  process.exit(2);
}

async function op(name, args) {
  const res = await fetch(`${base.replace(/\/$/, "")}/api/v1/${name}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${name}: ${res.status} ${JSON.stringify(body)}`);
  return body.result;
}

const itinerary = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,700&family=Inter:wght@400;600&display=swap">
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif;background:#fbf6ee;color:#2a1d12}
header{padding:48px 40px 24px;background:linear-gradient(160deg,#f0c27b,#e07a5f);color:#2a1d12}
h1{font-family:Fraunces,serif;font-size:56px;line-height:1;margin:0 0 8px;letter-spacing:-.02em}
header p{margin:0;font-size:17px;opacity:.85}
.days{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;padding:28px 40px 40px}
.day{background:#fff;border-radius:14px;padding:18px 20px;box-shadow:0 1px 0 #00000010}
.day b{display:block;font-family:Fraunces,serif;font-size:22px;margin-bottom:6px}
.day small{color:#a0522d;font-weight:600;letter-spacing:.06em;text-transform:uppercase;font-size:11px}
.day ul{margin:10px 0 0;padding-left:18px;line-height:1.6;font-size:14px}
</style></head><body>
<header><h1>Lisbon, five days</h1><p>March 12 to 16 · tram 28, pastéis, and one day trip to Sintra</p></header>
<section class="days">
<div class="day"><small>Wed 12</small><b>Alfama</b><ul><li>Land 11:40, check in</li><li>Miradouro de Santa Luzia</li><li>Fado at Tasca do Chico</li></ul></div>
<div class="day"><small>Thu 13</small><b>Belém</b><ul><li>Pastéis de Belém, early</li><li>Jerónimos Monastery</li><li>MAAT at sunset</li></ul></div>
<div class="day"><small>Fri 14</small><b>Sintra</b><ul><li>Train from Rossio 9:11</li><li>Pena Palace</li><li>Back for dinner (vote below)</li></ul></div>
<div class="day"><small>Sat 15</small><b>Príncipe Real</b><ul><li>Market and garden</li><li>LX Factory</li><li>Rooftop at Park</li></ul></div>
</section></body></html>`;

const stays = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;font-family:ui-sans-serif,system-ui,sans-serif;background:#0f1115;color:#e8eaed;padding:32px}
h1{font-size:26px;margin:0 0 4px;letter-spacing:-.01em} p.sub{margin:0 0 24px;color:#9aa0a6}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.c{background:#181b21;border:1px solid #262a33;border-radius:16px;overflow:hidden;display:flex;flex-direction:column}
.img{height:120px} .b{padding:16px;display:grid;gap:6px;flex:1}
.b h2{font-size:17px;margin:0} .b span{color:#9aa0a6;font-size:13px}
.price{font-size:22px;font-weight:700} .price small{font-size:13px;color:#9aa0a6;font-weight:400}
button{margin:0 16px 16px;padding:10px;border-radius:10px;border:0;background:#e8eaed;color:#0f1115;font-weight:600;font-size:14px;cursor:pointer}
</style></head><body>
<h1>Where should we stay?</h1><p class="sub">Three options under €180 a night, all walkable to the river.</p>
<div class="grid">
<div class="c"><div class="img" style="background:linear-gradient(135deg,#355c7d,#6c5b7b)"></div><div class="b"><h2>Memmo Alfama</h2><span>Rooftop pool · 9.1 rating</span><div class="price">€174 <small>/ night</small></div></div><button data-tack-send="pick" data-tack-data='{"hotel":"Memmo Alfama"}'>Book this one</button></div>
<div class="c"><div class="img" style="background:linear-gradient(135deg,#c06c84,#f8b195)"></div><div class="b"><h2>The Lumiares</h2><span>Bairro Alto · kitchenette</span><div class="price">€158 <small>/ night</small></div></div><button data-tack-send="pick" data-tack-data='{"hotel":"The Lumiares"}'>Book this one</button></div>
<div class="c"><div class="img" style="background:linear-gradient(135deg,#2a9d8f,#e9c46a)"></div><div class="b"><h2>Casa do Príncipe</h2><span>Quiet · garden view</span><div class="price">€139 <small>/ night</small></div></div><button data-tack-send="pick" data-tack-data='{"hotel":"Casa do Príncipe"}'>Book this one</button></div>
</div></body></html>`;

const budget = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;font-family:"SF Mono",ui-monospace,Menlo,monospace;background:#fff;color:#111;padding:32px 36px}
h1{font-size:14px;letter-spacing:.12em;text-transform:uppercase;margin:0 0 20px;color:#666}
.total{font-size:64px;font-weight:700;letter-spacing:-.04em;margin:0 0 24px}
.row{display:grid;grid-template-columns:120px 1fr 70px;gap:12px;align-items:center;margin:10px 0;font-size:14px}
.bar{height:12px;background:#eee;border-radius:6px;overflow:hidden}.bar i{display:block;height:100%;background:#111}
</style></head><body>
<h1>Trip budget · live</h1><div class="total">€1,842</div>
<div class="row"><span>Flights</span><div class="bar"><i style="width:62%"></i></div><span>€612</span></div>
<div class="row"><span>Stay</span><div class="bar"><i style="width:80%"></i></div><span>€790</span></div>
<div class="row"><span>Food</span><div class="bar"><i style="width:34%"></i></div><span>€300</span></div>
<div class="row"><span>Sintra</span><div class="bar"><i style="width:14%"></i></div><span>€140</span></div>
</body></html>`;

const deck = `# Eat your way through Lisbon

Six stops, one afternoon.

---

## 1. Time Out Market

Start here. Get the croquetes at Croqueteria.

---

## 2. Manteigaria

The other pastel de nata. Warm, with cinnamon.

---

## 3. A Ginjinha

A shot of cherry liqueur, standing on the street.`;

const doc = `# Neighborhoods, quickly

**Alfama.** The oldest part of town. Steep, tiled, and full of fado at night.

**Baixa and Chiado.** Grand squares and shopping. Easy base, a bit busy.

**Príncipe Real.** Leafy, calm, good food. Where locals go on Saturday.

**Belém.** Monuments by the river, and the original pastéis.`;

const sections = ["Plan", "Stays", "Ideas"];
const trip = await op("create_board", { title: "Lisbon in March", description: "Five days, March 12 to 16", sections });
const b = trip.id;

await op("tack", { board_id: b, kind: "page", title: "Itinerary", section: "Plan", content: itinerary, card: { summary: "Day by day, with the Sintra trip on Friday" } });
const stay = await op("tack", { board_id: b, kind: "page", title: "Pick a stay", section: "Stays", content: stays, card: { summary: "Three options under €180 a night", ask: "Which one should I book?", ask_label: "Pick one" } });
const money = await op("tack", { board_id: b, kind: "page", title: "Budget", section: "Plan", content: budget, card: { summary: "Updates as I book things" } });
await op("tack", { board_id: b, kind: "poll", title: "Dinner on Friday", section: "Plan", data: { question: "Where for dinner after Sintra?", options: ["Cervejaria Ramiro", "Taberna da Rua das Flores", "Somewhere near the hotel"] }, card: { ask: "Vote for Friday dinner", ask_label: "Vote" } });
await op("tack", { board_id: b, kind: "checklist", title: "Packing", section: "Plan", data: { items: ["Passport", "Comfortable shoes", "Rain jacket", "Adapter (type F)", "Sintra train tickets"] } });
await op("tack", { board_id: b, kind: "deck", title: "Food tour", section: "Ideas", content: deck, card: { summary: "Six stops for one afternoon" } });
await op("tack", { board_id: b, kind: "doc", title: "Neighborhoods", section: "Ideas", content: doc, card: { summary: "Where to stay and where to wander" } });
await op("tack", { board_id: b, kind: "note", title: "Flights", section: "Plan", data: { text: "TP 1351 out Wed 12, 08:05. Back Sun 16, 19:40. Seats 14A and 14B." } });
await op("set_status", { board_id: b, tack_id: money.id, text: "Checking flight prices" });

for (const [title, description] of [["Kitchen remodel", "Quotes, samples and a timeline"], ["Weekly digest", "What happened in AI this week"]]) {
  await op("create_board", { title, description });
}

console.log(JSON.stringify({ board: b, board_url: trip.url, stay_url: stay.url }));
