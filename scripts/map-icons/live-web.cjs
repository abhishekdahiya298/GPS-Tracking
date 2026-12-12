// Web Live 3D sprites. North is forward. MapLibre rotates about the canvas centre.
const path = require("node:path");
const web = path.resolve(__dirname, "../../apps/web");
const next = require.resolve("next", { paths: [web] });
const sharp = require(require.resolve("sharp", { paths: [next] }));

const finishes = {
  moving: ["#075238", "#14ab63", "#88edb1"],
  idle: ["#904109", "#f78d09", "#ffe190"],
  stopped: ["#99182b", "#f2363e", "#ffa294"],
  parked: ["#5222ac", "#8751ee", "#d1afff"],
  offline: ["#36465c", "#75869f", "#c8d5e4"]
};

function vehicle(kind, [dark, mid, light]) {
  const truck = kind === "truck";
  const trailer = kind === "trailer";
  const car = kind === "car";
  const height = { truck: 68, trailer: 56, tractor: 54, car: 46 }[kind];
  const end = height - 4;
  const box = truck ? 27 : 9;
  const cab = truck ? 23 : car ? end : 28;
  const width = car ? 10 : 12;
  const wheels = (y) => [-13, 8].map(x =>
    `<rect x="${x}" y="${y}" width="5" height="6" rx="1.6" fill="#152135" stroke="#435062"/>`
  ).join("");
  const lights = (y) => [-10, 5].map(x =>
    `<rect x="${x}" y="${y}" width="5" height="1.8" rx=".6" fill="#ff5349" stroke="#781c23" stroke-width=".5"/>`
  ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="108" height="${height * 3}" viewBox="-18 0 36 ${height}">
    <defs>
      <linearGradient id="paint">
        <stop stop-color="${dark}"/><stop offset=".14" stop-color="${mid}"/>
        <stop offset=".29" stop-color="${light}"/><stop offset=".54" stop-color="${mid}"/>
        <stop offset=".83" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/>
      </linearGradient>
      <linearGradient id="glass" x2=".45" y2="1">
        <stop stop-color="#a5dafa"/><stop offset=".44" stop-color="#344f67"/><stop offset=".48" stop-color="#192e45"/><stop offset="1" stop-color="#091527"/>
      </linearGradient>
      <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="1.1"/>
      </filter>
    </defs>
    <rect x="${-width}" y="4" width="${2*width}" height="${end-3}" rx="5" fill="#071426" opacity=".55" filter="url(#shadow)"/>
    <rect x="${-width}" y="4" width="${2*width}" height="${end-4}" rx="5" fill="#202e40" stroke="white" stroke-width="3.4"/>
    ${trailer ? '<rect x="-5" y="4" width="10" height="7" rx="2" fill="#526277" stroke="white"/>' : `
      <rect x="${1-width}" y="4" width="${2*width-2}" height="${cab-4}" rx="5" fill="url(#paint)" stroke="${dark}"/>
      <path d="M-8 13 Q0 9 8 13 L6 18 Q0 16 -6 18Z" fill="url(#glass)" stroke="${dark}" stroke-width=".6"/>
      <path d="M-7 7l3 -1 M7 7l-3 -1" stroke="#fffde1" stroke-width="2" stroke-linecap="round"/>
      <path d="M-2 5h4" stroke="${dark}" stroke-width="1.5"/>
      ${[-1,1].map(s => `<g transform="scale(${s} 1)">
        <path d="M8.4 14 L7 19 V${cab-3} L${width-2} ${cab-5} Z" fill="#132639"/>
        <rect x="${width-2}" y="12" width="4" height="4.5" rx="1.5" fill="${dark}" stroke="white" stroke-width=".8"/>
      </g>`).join("")}
      <rect x="-6" y="18.5" width="12" height="${car ? 10 : cab-19}" rx="2" fill="url(#paint)" stroke="${light}" stroke-width=".6"/>
    `}
    ${truck || trailer ? `
      <rect x="-11.5" y="${box}" width="23" height="${end-box}" rx="2" fill="url(#paint)" stroke="${dark}"/>
      <rect x="-9" y="${box+2}" width="18" height="${end-box-6}" rx="1" fill="${mid}" stroke="${light}" stroke-width=".8"/>
      ${Array.from({length: 5}, (_,i) => `<path d="M-8 ${box+5+i*(end-box-12)/4}h16" stroke="${dark}" opacity=".46"/>`).join("")}
      <path d="M-10 ${end-2}h20" stroke="#233243" stroke-width="3"/>
    ` : car ? `
      <path d="M-6 30h12l2 5Q0 38 -8 35Z" fill="url(#glass)"/>
    ` : `
      <path d="M-6 29v18 M6 29v18" stroke="#8b9aaa" stroke-width="2"/>
      ${wheels(33)}${wheels(40)}
      <circle cy="39" r="5.5" fill="#9eafbe" stroke="#0c1728"/>
      <path d="M0 39v6" stroke="#1a2435" stroke-width="3"/>
      <circle cy="39" r="2" fill="#172236"/>
      <rect x="-10" y="46" width="20" height="4" rx="1" fill="${mid}"/>
    `}
    ${lights(end-3)}
  </svg>`;
}

async function build() {
  for (const kind of ["tractor", "truck", "trailer", "car"]) {
    for (const [state, paint] of Object.entries(finishes)) {
      await sharp(Buffer.from(vehicle(kind, paint))).png().toFile(
        path.join(web, "public/fleet-art/map/icons", `top-${kind}-${state}.png`)
      );
    }
  }
}
build().catch(error => { console.error(error); process.exitCode = 1; });
