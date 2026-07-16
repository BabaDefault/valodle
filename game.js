// ---------- Game state ----------
const state = {
  phase: "draft", // draft | region | qualifier | groups | playoffs | result
  round: 1,
  lockedSlots: [],
  roster: [],
  usedTeamsInDraft: [],
  currentPool: [],
  region: null,         // chosen VCT super-region
  seed: null,           // 1,2,4 or null (failed to qualify)
  rivals: [],           // the 3 regional rivals (become your region's other reps)
  group: null,          // user's group GSL state
  allGroups: null,      // groups A-D team lists + AI results
  bracket: null,        // double-elim structure
  finish: null,
  history: [],          // {label, score, maps, won, summary}
};

const root = document.getElementById("app");
const USER_LABEL = "Your Team";
const SUPER_REGIONS = ["Americas", "EMEA", "Pacific", "CN"];
const REGION_OF = {
  NA: "Americas", BR: "Americas", LATAM: "Americas", Americas: "Americas",
  EMEA: "EMEA",
  KR: "Pacific", JP: "Pacific", APAC: "Pacific", Pacific: "Pacific",
  CN: "CN",
};

// ---------- Utilities ----------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function teamLabel(t) { return `${t.year} ${t.team}`; }
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function pickN(arr, n) { return shuffle(arr).slice(0, n); }
function superRegion(t) { return REGION_OF[t.region] || null; }
function nameOf(t) { return t.isUser ? USER_LABEL : teamLabel(t); }

function photoHtml(p, cls) {
  if (p.photo) return `<img class="${cls}" src="${p.photo}" alt="${p.name}" loading="lazy" onerror="this.classList.add('img-fail')">`;
  return `<div class="${cls} ph-fallback">${p.name.slice(0, 2).toUpperCase()}</div>`;
}
function logoHtml(team, cls) {
  if (team.logo) return `<img class="${cls}" src="${team.logo}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`;
  return "";
}

// Buckets an average player `power` into the same 1-5 tier scale real teams
// use (see POWER_TIER_CUTOFFS in data.js), so a drafted 5-stack is scored on
// identical footing to historical rosters instead of a separate formula.
function powerToTier(power) {
  const c = POWER_TIER_CUTOFFS;
  if (power <= c[0]) return 1;
  if (power <= c[1]) return 2;
  if (power <= c[2]) return 3;
  if (power <= c[3]) return 4;
  return 5;
}

function userTeam() {
  const avgPower = state.roster.reduce((s, p) => s + (p.power || 0), 0) / state.roster.length;
  return {
    team: USER_LABEL, year: "", region: state.region || "", logo: "",
    tier: powerToTier(avgPower),
    players: state.roster,
    isUser: true,
  };
}

function drawRegionTeams(region, n, excludeLabels) {
  const used = new Set(excludeLabels);
  let pool = TEAMS.filter((t) => superRegion(t) === region && !used.has(teamLabel(t)));
  if (pool.length < n) pool = TEAMS.filter((t) => !used.has(teamLabel(t)));
  return pickN(pool, n);
}

// ---------- Draft ----------
function rollDraftPool() {
  const available = TEAMS.filter((t) => !state.usedTeamsInDraft.includes(teamLabel(t)));
  state.currentPool = pickN(available.length >= 3 ? available : TEAMS, 3);
}

function isSelectable(player) { return !state.lockedSlots.includes(player.slot); }

function selectPlayer(team, player) {
  if (!isSelectable(player)) return;
  state.roster.push({ ...player, team: team.team, year: team.year, region: team.region });
  state.lockedSlots.push(player.slot);
  state.usedTeamsInDraft.push(teamLabel(team));
  if (state.roster.length >= 5) {
    state.phase = "region";
    render();
    return;
  }
  state.round += 1;
  rollDraftPool();
  render();
}

function renderDraft() {
  const teamsHtml = state.currentPool.map((team, tIdx) => {
    const playersHtml = team.players.map((p) => {
      const selectable = isSelectable(p);
      return `
        <div class="player-card ${selectable ? "selectable" : "locked"}">
          <div class="player-card-top">
            ${photoHtml(p, "player-photo")}
            <div>
              <div class="player-slot-tag">${p.slot}</div>
              <div class="player-name">${p.name}</div>
              <div class="player-roles">${p.agentRoles.join(" / ")}</div>
            </div>
          </div>
          <div class="player-traits">${p.traits.map((t) => `<span class="trait-pill">${t}</span>`).join("")}</div>
          ${selectable
            ? `<button class="select-btn" data-team="${tIdx}" data-player="${p.name}">SELECT</button>`
            : `<div class="locked-label">Slot filled</div>`}
        </div>`;
    }).join("");
    return `
      <div class="team-card">
        <div class="team-header">
          <span class="team-header-left">${logoHtml(team, "team-logo")} ${teamLabel(team)}</span>
          <span class="region-tag">${team.region}</span>
        </div>
        <div class="player-grid">${playersHtml}</div>
      </div>`;
  }).join("");

  root.innerHTML = `
    <div class="draft-screen">
      <h1>Draft Your Roster</h1>
      <div class="round-indicator">Round ${state.round} of 5 &mdash; roles lock as you pick &middot; still needed: <strong>${SLOTS.filter((s) => !state.lockedSlots.includes(s)).join(", ")}</strong></div>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <div class="teams-row">${teamsHtml}</div>
    </div>`;

  root.querySelectorAll(".select-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const team = state.currentPool[Number(btn.dataset.team)];
      const player = team.players.find((p) => p.name === btn.dataset.player);
      selectPlayer(team, player);
    });
  });
}

function renderRosterStrip() {
  return SLOTS.map((slot) => {
    const p = state.roster.find((r) => r.slot === slot);
    if (!p) return `<div class="roster-slot empty"><div class="slot-name">${slot}</div><div>&mdash;</div></div>`;
    return `<div class="roster-slot filled">
      ${photoHtml(p, "roster-photo")}
      <div class="slot-name">${slot}</div><div class="roster-player-name">${p.name}</div>
      <div class="slot-sub">${p.year} ${p.team}</div></div>`;
  }).join("");
}

// ---------- Region selection ----------
function renderRegionPick() {
  const counts = {};
  for (const r of SUPER_REGIONS) counts[r] = TEAMS.filter((t) => superRegion(t) === r).length;
  root.innerHTML = `
    <div class="bracket-screen">
      <h1>Choose Your Region</h1>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <p class="stage-desc">Your team enters the VCT league of one region. You'll fight through its regional stage for a Champions seed &mdash; and your three regional rivals come to Champions with you.</p>
      <div class="region-grid">
        ${SUPER_REGIONS.map((r) => `
          <button class="region-card" data-region="${r}">
            <div class="region-name">${r}</div>
            <div class="region-count">${counts[r]} historical teams</div>
          </button>`).join("")}
      </div>
    </div>`;
  root.querySelectorAll(".region-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.region = btn.dataset.region;
      state.rivals = drawRegionTeams(state.region, 5, []);
      state.phase = "qualifier";
      render();
    });
  });
}

// ---------- Simulation engine (traits + economy + hidden tier) ----------
const WIN_REWARD = 3000, BASE_LOSS_BONUS = 1900, STREAK_INCREMENT = 500,
  MAX_LOSS_BONUS = 2900, MAX_CREDITS = 9000, COST_FULL_BUY = 3900, COST_FORCE_BUY = 2500;

function determineBuyStatus(econ) {
  if (econ.credits >= COST_FULL_BUY) { econ.credits -= COST_FULL_BUY; return "FULL_BUY"; }
  if (econ.credits >= COST_FORCE_BUY) { econ.credits -= COST_FORCE_BUY; return "FORCE_BUY"; }
  return "ECO_SAVE";
}
function distributeRoundFunds(econ, won) {
  if (won) { econ.credits += WIN_REWARD; econ.lossStreak = 0; }
  else {
    econ.credits += Math.min(BASE_LOSS_BONUS + econ.lossStreak * STREAK_INCREMENT, MAX_LOSS_BONUS);
    econ.lossStreak += 1;
  }
  econ.credits = Math.min(econ.credits, MAX_CREDITS);
}
function economyDelta(aBuy, bBuy) {
  const tiers = { FULL_BUY: 2, FORCE_BUY: 1, PISTOL: 0, ECO_SAVE: -1 };
  const diff = tiers[aBuy] - tiers[bBuy];
  if (diff === 0) return 0;
  return [0, 12, 20, 30][Math.abs(diff)] * Math.sign(diff);
}

const TRAIT_RULES = [
  { label: "explosive entries", apply(c) {
      if (!c.att.includes("Hyper-Aggressive Entry")) return 0;
      return c.def.some((t) => ["Site Lockdown", "Impeccable Solo Hold"].includes(t)) ? -5 : 11;
    } },
  { label: "first-blood pressure", apply(c) { return c.att.includes("First Blood Specialist") ? 4 : 0; } },
  { label: "info gathering", apply(c) { return c.att.includes("Flawless Info Gathering") ? 5 : 0; } },
  { label: "mid-round calling", apply(c) {
      const a = c.att.some((t) => ["Mid-Round Master", "High-Structure Anti-Stratting"].includes(t));
      const d = c.def.some((t) => ["Mid-Round Master", "High-Structure Anti-Stratting"].includes(t));
      return a && !d ? 8 : !a && d ? -6 : 0;
    } },
  { label: "retake discipline", apply(c) { return c.def.includes("Flawless Site Retakes") ? -7 : 0; } },
  { label: "star firepower", apply(c) {
      const a = c.att.filter((t) => ["Highlight Reel Ops", "Star Fragger"].includes(t)).length;
      const d = c.def.filter((t) => ["Highlight Reel Ops", "Star Fragger"].includes(t)).length;
      return clamp((a - d) * 3, -9, 9);
    } },
  { label: "clutch play", apply(c) {
      let x = 0;
      if (c.att.includes("Clutch Factor")) x += c.late ? 8 : 3;
      if (c.def.includes("Clutch Factor")) x -= c.late ? 8 : 3;
      return x;
    } },
  { label: "map flexibility", apply(c) {
      const a = c.att.filter((t) => ["Flex Fragger", "Ultimate Agent Pool", "Space Creator", "Utility Precision"].includes(t)).length;
      const d = c.def.filter((t) => ["Flex Fragger", "Ultimate Agent Pool", "Space Creator", "Utility Precision"].includes(t)).length;
      return clamp((a - d) * 2, -6, 6);
    } },
];

function flattenTraits(team) { return team.players.flatMap((p) => p.traits); }

// One map, round by round.
function simulateMap(teamA, teamB) {
  const traitsA = flattenTraits(teamA), traitsB = flattenTraits(teamB);
  const tierEdge = ((teamA.tier || 3) - (teamB.tier || 3)) * 4;
  let a = 0, b = 0, round = 1;
  const econA = { credits: 800, lossStreak: 0 }, econB = { credits: 800, lossStreak: 0 };
  const impact = {};

  while (a < 13 && b < 13 && round <= 30) {
    if (round === 13) {
      econA.credits = 800; econA.lossStreak = 0;
      econB.credits = 800; econB.lossStreak = 0;
    }
    const pistol = round === 1 || round === 13;
    const buyA = pistol ? "PISTOL" : determineBuyStatus(econA);
    const buyB = pistol ? "PISTOL" : determineBuyStatus(econB);
    const aAttacking = round <= 12 ? round % 2 !== 0 : round % 2 === 0;

    const ctx = {
      att: aAttacking ? traitsA : traitsB,
      def: aAttacking ? traitsB : traitsA,
      late: round > 18 && Math.abs(a - b) <= 2,
    };
    let attackerWin = 50
      + economyDelta(aAttacking ? buyA : buyB, aAttacking ? buyB : buyA)
      + (aAttacking ? tierEdge : -tierEdge);
    for (const rule of TRAIT_RULES) {
      const d = rule.apply(ctx);
      if (d !== 0) {
        attackerWin += d;
        impact[rule.label] = (impact[rule.label] || 0) + (aAttacking ? d : -d);
      }
    }
    attackerWin = clamp(attackerWin, 8, 92);
    const attackerWon = Math.random() * 100 < attackerWin;
    const aWon = aAttacking ? attackerWon : !attackerWon;
    distributeRoundFunds(econA, aWon);
    distributeRoundFunds(econB, !aWon);
    if (aWon) a++; else b++;
    round++;
  }
  if (a < 13 && b < 13) { if (a > b) a = 13; else b = 13; }
  return { aWon: a === 13, scoreA: a, scoreB: b, impact };
}

// Best-of-N series of maps.
function playSeries(teamA, teamB, bestOf = 3) {
  const need = Math.ceil(bestOf / 2);
  let winsA = 0, winsB = 0;
  const maps = [];
  const totalImpact = {};
  while (winsA < need && winsB < need) {
    const m = simulateMap(teamA, teamB);
    maps.push(`${m.scoreA}-${m.scoreB}`);
    for (const [k, v] of Object.entries(m.impact)) totalImpact[k] = (totalImpact[k] || 0) + v;
    if (m.aWon) winsA++; else winsB++;
  }
  const entries = Object.entries(totalImpact).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]));
  let summary = "an even series decided in the final rounds";
  if (entries[0]) {
    const beneficiary = entries[0][1] > 0 ? teamA : teamB;
    summary = `${beneficiary.isUser ? "your" : nameOf(beneficiary) + "'s"} ${entries[0][0]} tipped the series`;
  }
  return { aWon: winsA > winsB, score: `${winsA}-${winsB}`, maps, summary };
}

function playUserSeries(opp, bestOf = 3, stageLabel = "") {
  const res = playSeries(userTeam(), opp, bestOf);
  state.history.push({
    stage: stageLabel,
    label: nameOf(opp),
    score: res.score,
    maps: res.maps.join(", "),
    won: res.aWon,
    summary: res.summary,
  });
  return res.aWon;
}

function historyLogHtml() {
  return state.history.map((r) =>
    `<div class="stage-result ${r.won ? "win" : "loss"}">
      <strong>${r.won ? "W" : "L"} ${r.score}</strong> vs ${r.label}
      ${r.stage ? `<span class="stage-chip">${r.stage}</span>` : ""}
      <span class="map-scores">(${r.maps})</span> &mdash; ${r.summary}</div>`).join("");
}

// ---------- Regional qualifier ----------
function renderQualifier() {
  root.innerHTML = `
    <div class="bracket-screen">
      <h1>${state.region} &mdash; Regional Stage</h1>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <p class="stage-desc">Five quick Bo3s against your region decide your Champions seed:
        5-0 takes the #1 seed and the easiest group, 2-3 scrapes in as the #4 seed into a
        group of death &mdash; and 1-4 or worse misses Champions entirely.</p>
      <div class="group-box">
        <div class="matchup-title">Your Regional Rivals</div>
        <div class="group-teams">${state.rivals.map((t) =>
          `<div class="group-team">${logoHtml(t, "team-logo")}<span>${teamLabel(t)}</span></div>`).join("")}</div>
      </div>
      <button id="simulate-btn" class="select-btn">SIMULATE REGIONAL STAGE</button>
    </div>`;
  document.getElementById("simulate-btn").addEventListener("click", () => {
    let wins = 0;
    for (const rival of state.rivals) {
      if (playUserSeries(rival, 3, "Regional")) wins++;
    }
    if (wins <= 1) {
      eliminate(`${wins}-${5 - wins} in the ${state.region} regional stage &mdash; your team missed Champions entirely`);
      return;
    }
    state.seed = 6 - wins; // 5-0 -> #1, 4-1 -> #2, 3-2 -> #3, 2-3 -> #4
    buildGroups();
    state.phase = "groups";
    render();
  });
}

// ---------- Champions groups (A-D, one team per region each) ----------
function buildGroups() {
  const exclude = [...state.rivals.map(teamLabel)];
  const otherRegions = SUPER_REGIONS.filter((r) => r !== state.region);

  // 4 reps per other region, ranked strongest -> weakest
  const reps = {};
  for (const r of otherRegions) {
    reps[r] = drawRegionTeams(r, 4, exclude).sort((a, b) => (b.tier || 3) - (a.tier || 3));
    exclude.push(...reps[r].map(teamLabel));
  }

  // your seed picks how strong your group is: seed 1 -> weakest reps (rank 4),
  // seed 2 -> rank 3, seed 3 -> rank 2, seed 4 -> the strongest reps (rank 1)
  const rankIdx = 4 - state.seed;
  const userGroupTeams = otherRegions.map((r) => reps[r].splice(rankIdx, 1)[0]);

  // the 3 strongest of your 5 regional rivals take the region's other
  // Champions slots and fill groups B-D (one team per region each)
  const rivalPool = shuffle(state.rivals.slice()
    .sort((a, b) => (b.tier || 3) - (a.tier || 3)).slice(0, 3));
  const otherGroups = [0, 1, 2].map((i) => {
    const g = otherRegions.map((r) => reps[r][i]);
    g.push(rivalPool[i]);
    return shuffle(g);
  });

  state.allGroups = {
    user: { teams: userGroupTeams, qualifiers: null },
    others: otherGroups.map((g) => ({ teams: g, qualifiers: null })),
  };
  state.group = {
    teams: userGroupTeams,
    stage: "opening",
    wins: 0, losses: 0,
    nextOpp: userGroupTeams[0],
    cw: null, cl: null,     // winner/loser of the other opening match
    openingOpp: userGroupTeams[0],
  };
}

// Full GSL for an AI group: returns [firstQualifier, secondQualifier]
function simGroupGSL(teams) {
  const [t0, t1, t2, t3] = teams;
  const o1 = playSeries(t0, t1), o2 = playSeries(t2, t3);
  const w1 = o1.aWon ? t0 : t1, l1 = o1.aWon ? t1 : t0;
  const w2 = o2.aWon ? t2 : t3, l2 = o2.aWon ? t3 : t2;
  const wm = playSeries(w1, w2);
  const first = wm.aWon ? w1 : w2, wmLoser = wm.aWon ? w2 : w1;
  const em = playSeries(l1, l2);
  const emWinner = em.aWon ? l1 : l2;
  const dm = playSeries(wmLoser, emWinner);
  const second = dm.aWon ? wmLoser : emWinner;
  return [first, second];
}

function renderGroups() {
  const g = state.group;
  const stageTitle = g.stage === "opening" ? "Group Opening Match"
    : g.stage === "second"
      ? (g.wins === 1 ? "Winners' Match (win to qualify first)" : "Elimination Match (lose and go home)")
      : "Decider Match (winner takes the group's last playoff spot)";
  const groupList = [userTeam(), ...g.teams].map((t) =>
    `<div class="group-team">${logoHtml(t, "team-logo")}<span>${nameOf(t)}</span><span class="region-tag">${t.isUser ? state.region : superRegion(t) || t.region}</span></div>`).join("");

  root.innerHTML = `
    <div class="bracket-screen">
      <h1>Champions &mdash; Group Stage</h1>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <div class="group-box">
        <div class="matchup-title">Your Group (#${state.seed} seed &mdash; one team per region)</div>
        <div class="group-teams">${groupList}</div>
      </div>
      <div class="results-log">${historyLogHtml()}</div>
      ${matchupCard(stageTitle, g.nextOpp)}
    </div>`;
  document.getElementById("simulate-btn").addEventListener("click", groupStep);
}

function matchupCard(title, opp, btnText = "SIMULATE MATCH") {
  const oppPlayers = opp.players.map((p) =>
    `<div class="opp-player">${photoHtml(p, "opp-photo")}<div><span class="player-slot-tag small">${p.slot}</span> ${p.name}</div></div>`).join("");
  return `
    <div class="matchup-card">
      <div class="matchup-title">${title}</div>
      <div class="opponent-label">${logoHtml(opp, "team-logo")} vs ${teamLabel(opp)} <span class="region-tag">${superRegion(opp) || opp.region}</span></div>
      <div class="opp-roster">${oppPlayers}</div>
      <button id="simulate-btn" class="select-btn">${btnText}</button>
    </div>`;
}

function groupStep() {
  const g = state.group;
  const won = playUserSeries(g.nextOpp, 3, "Groups");
  if (won) g.wins++; else g.losses++;
  const [B, C, D] = [g.openingOpp, g.teams[1], g.teams[2]];

  if (g.stage === "opening") {
    const other = playSeries(C, D);
    g.cw = other.aWon ? C : D;
    g.cl = other.aWon ? D : C;
    g.stage = "second";
    g.nextOpp = won ? g.cw : g.cl;
  } else if (g.stage === "second") {
    if (g.wins === 2) { finishUserGroup(userTeam(), null, g); return; } // qualified 1st; 2nd decided below
    if (g.losses === 2) { eliminate("0-2 in the Champions group stage"); return; }
    g.stage = "decider";
    if (g.wins === 1 && g.losses === 1 && state.history[state.history.length - 1].won === false) {
      // won opener, lost winners' match -> decider vs winner of (B vs cl)
      const em = playSeries(B, g.cl);
      g.nextOpp = em.aWon ? B : g.cl;
      g.firstQualifier = g.cw;
    } else {
      // lost opener, won elimination -> decider vs loser of winners' match (B vs cw)
      const wm = playSeries(B, g.cw);
      g.firstQualifier = wm.aWon ? B : g.cw;
      g.nextOpp = wm.aWon ? g.cw : B;
    }
  } else {
    if (won) { finishUserGroup(g.firstQualifier, userTeam(), g); return; }
    eliminate("lost the group decider &mdash; one series short of playoffs"); return;
  }
  render();
}

function finishUserGroup(first, second, g) {
  // If user qualified first, sim the rest of the group for the 2nd spot.
  if (first.isUser && !second) {
    // decider: loser of user's winners' match vs elimination winner
    const wmLoser = g.nextOpp; // the team user just beat in winners' match
    const otherTwo = [g.openingOpp, g.cw, g.cl].filter((t) => t !== wmLoser);
    const em2 = playSeries(otherTwo[0], otherTwo[1]);
    const dm = playSeries(wmLoser, em2.aWon ? otherTwo[0] : otherTwo[1]);
    second = dm.aWon ? wmLoser : (em2.aWon ? otherTwo[0] : otherTwo[1]);
  }
  state.allGroups.user.qualifiers = [first, second];
  state.allGroups.others.forEach((og) => { og.qualifiers = simGroupGSL(og.teams); });
  buildPlayoffs();
  state.phase = "playoffs";
  render();
}

// ---------- Playoffs: 8-team double elimination, seeded from groups ----------
function buildPlayoffs() {
  const [A1, A2] = state.allGroups.user.qualifiers;
  const [B1, B2] = state.allGroups.others[0].qualifiers;
  const [C1, C2] = state.allGroups.others[1].qualifiers;
  const [D1, D2] = state.allGroups.others[2].qualifiers;
  state.bracket = {
    ubqf: [[A1, B2], [B1, A2], [C1, D2], [D1, C2]],
    ubsf: [[null, null], [null, null]],
    ubf: [null, null],
    lbr1: [[null, null], [null, null]],
    lbr2: [[null, null], [null, null]],
    lbsf: [null, null],
    lbf: [null, null],
    gf: [null, null],
    results: {},
    done: false, champion: null,
  };
}

function bracketMatches(b) {
  return [
    { id: "ubqf0", pair: b.ubqf[0], feeds: { win: ["ubsf", 0, 0], lose: ["lbr1", 0, 0] } },
    { id: "ubqf1", pair: b.ubqf[1], feeds: { win: ["ubsf", 0, 1], lose: ["lbr1", 0, 1] } },
    { id: "ubqf2", pair: b.ubqf[2], feeds: { win: ["ubsf", 1, 0], lose: ["lbr1", 1, 0] } },
    { id: "ubqf3", pair: b.ubqf[3], feeds: { win: ["ubsf", 1, 1], lose: ["lbr1", 1, 1] } },
    { id: "ubsf0", pair: b.ubsf[0], feeds: { win: ["ubf", null, 0], lose: ["lbr2", 0, 0] } },
    { id: "ubsf1", pair: b.ubsf[1], feeds: { win: ["ubf", null, 1], lose: ["lbr2", 1, 0] } },
    { id: "lbr10", pair: b.lbr1[0], feeds: { win: ["lbr2", 0, 1], lose: null } },
    { id: "lbr11", pair: b.lbr1[1], feeds: { win: ["lbr2", 1, 1], lose: null } },
    { id: "lbr20", pair: b.lbr2[0], feeds: { win: ["lbsf", null, 0], lose: null } },
    { id: "lbr21", pair: b.lbr2[1], feeds: { win: ["lbsf", null, 1], lose: null } },
    { id: "lbsf", pair: b.lbsf, feeds: { win: ["lbf", null, 0], lose: null } },
    { id: "ubf", pair: b.ubf, feeds: { win: ["gf", null, 0], lose: ["lbf", null, 1] } },
    { id: "lbf", pair: b.lbf, feeds: { win: ["gf", null, 1], lose: null } },
    { id: "gf", pair: b.gf, feeds: { win: null, lose: null } },
  ];
}

function placeTeam(b, feed, team) {
  if (!feed) return;
  const [arr, i, j] = feed;
  if (i === null) b[arr][j] = team;
  else b[arr][i][j] = team;
}

function matchReady(m, b) { return m.pair && m.pair[0] && m.pair[1] && !b.results[m.id]; }
function isUserMatch(m) { return m.pair[0] && m.pair[1] && m.pair.some((t) => t.isUser); }

function resolveAiMatch(b, m) {
  const res = playSeries(m.pair[0], m.pair[1], m.id === "gf" ? 5 : 3);
  const winner = res.aWon ? m.pair[0] : m.pair[1];
  const loser = res.aWon ? m.pair[1] : m.pair[0];
  b.results[m.id] = { winner, loser, score: res.score };
  placeTeam(b, m.feeds.win, winner);
  placeTeam(b, m.feeds.lose, loser);
  if (m.id === "gf") { b.done = true; b.champion = winner; }
}

function advanceBracket(b, userAlive = true) {
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const m of bracketMatches(b)) {
      if (!matchReady(m, b)) continue;
      if (userAlive && isUserMatch(m)) return m;
      resolveAiMatch(b, m);
      progressed = true;
    }
  }
  return null;
}

function playoffStep() {
  const b = state.bracket;
  const m = advanceBracket(b);
  if (!m) { render(); return; }
  const opp = m.pair.find((t) => !t.isUser);
  const me = m.pair.find((t) => t.isUser);
  const won = playUserSeries(opp, m.id === "gf" ? 5 : 3, slotName(m.id));
  const winner = won ? me : opp;
  const loser = won ? opp : me;
  b.results[m.id] = { winner, loser, score: state.history[state.history.length - 1].score };
  placeTeam(b, m.feeds.win, winner);
  placeTeam(b, m.feeds.lose, loser);
  if (m.id === "gf") {
    b.done = true; b.champion = winner;
    finishRun(won ? "champion" : "runner-up");
    return;
  }
  if (!won && !m.id.startsWith("ub")) {
    advanceBracket(b, false);
    eliminate(`knocked out in the ${slotName(m.id).toLowerCase()} &mdash; ${nameOf(b.champion)} went on to win it all`);
    return;
  }
  render();
}

function slotName(id) {
  return {
    ubqf: "Upper Quarterfinal", ubsf: "Upper Semifinal", ubf: "Upper Final",
    lbr1: "Lower Round 1", lbr2: "Lower Round 2", lbsf: "Lower Round 3",
    lbf: "Lower Final", gf: "Grand Final",
  }[id.replace(/[0-9]+$/, "")];
}

function renderPlayoffs() {
  const b = state.bracket;
  const next = advanceBracket(b);

  const cell = (m) => {
    const r = b.results[m.id];
    const line = (t, isWinner) => t
      ? `<div class="bk-team ${t.isUser ? "bk-user" : ""} ${r ? (isWinner ? "bk-win" : "bk-loss") : ""}">${logoHtml(t, "bk-logo")}${nameOf(t)}</div>`
      : `<div class="bk-team bk-tbd">TBD</div>`;
    return `<div class="bk-match ${next && next.id === m.id ? "bk-next" : ""}">
      <div class="bk-label">${slotName(m.id)}${r ? ` &middot; ${r.score}` : ""}</div>
      ${line(m.pair[0], r && m.pair[0] === r.winner)}
      ${line(m.pair[1], r && m.pair[1] === r.winner)}
    </div>`;
  };
  const ms = Object.fromEntries(bracketMatches(b).map((m) => [m.id, m]));
  const bracketHtml = `
    <div class="bk-scroll"><div class="bk-grid">
      <div class="bk-col"><div class="bk-col-title">Upper QF</div>${["ubqf0","ubqf1","ubqf2","ubqf3"].map((id) => cell(ms[id])).join("")}</div>
      <div class="bk-col"><div class="bk-col-title">Upper SF</div>${["ubsf0","ubsf1"].map((id) => cell(ms[id])).join("")}<div class="bk-col-title bk-col-gap">Lower R1</div>${["lbr10","lbr11"].map((id) => cell(ms[id])).join("")}</div>
      <div class="bk-col"><div class="bk-col-title">Upper Final</div>${cell(ms.ubf)}<div class="bk-col-title bk-col-gap">Lower R2</div>${["lbr20","lbr21"].map((id) => cell(ms[id])).join("")}</div>
      <div class="bk-col"><div class="bk-col-title">Lower R3 &amp; Final</div>${cell(ms.lbsf)}${cell(ms.lbf)}</div>
      <div class="bk-col"><div class="bk-col-title">Grand Final (Bo5)</div>${cell(ms.gf)}</div>
    </div></div>`;

  let actionHtml = "";
  if (next) {
    const opp = next.pair.find((t) => !t.isUser);
    actionHtml = matchupCard(slotName(next.id), opp);
  }

  root.innerHTML = `
    <div class="bracket-screen">
      <h1>Champions &mdash; Playoffs</h1>
      <div class="roster-summary">${renderRosterStrip()}</div>
      ${bracketHtml}
      <div class="results-log">${historyLogHtml()}</div>
      ${actionHtml}
    </div>`;
  const btn = document.getElementById("simulate-btn");
  if (btn) btn.addEventListener("click", playoffStep);
}

// ---------- End states ----------
function eliminate(reason) {
  state.finish = { won: false, reason };
  state.phase = "result";
  render();
}
function finishRun(place) {
  state.finish = {
    won: place === "champion",
    reason: place === "champion"
      ? `representing ${state.region}, your roster ran the full gauntlet and won Valorant Champions`
      : `runner-up &mdash; ${nameOf(state.bracket.champion)} took the trophy in the Grand Final`,
  };
  state.phase = "result";
  render();
}

function renderResult() {
  root.innerHTML = `
    <div class="result-screen">
      <h1>${state.finish.won ? "🏆 Champions Winner!" : "Run Over"}</h1>
      <p class="stage-desc">${state.finish.reason}</p>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <div class="results-log">${historyLogHtml()}</div>
      <button id="again-btn" class="select-btn">DRAFT A NEW TEAM</button>
    </div>`;
  document.getElementById("again-btn").addEventListener("click", () => {
    Object.assign(state, {
      phase: "draft", round: 1, lockedSlots: [], roster: [],
      usedTeamsInDraft: [], region: null, seed: null, rivals: [],
      group: null, allGroups: null, bracket: null, finish: null, history: [],
    });
    rollDraftPool();
    render();
  });
}

// ---------- Router ----------
function render() {
  if (state.phase === "draft") renderDraft();
  else if (state.phase === "region") renderRegionPick();
  else if (state.phase === "qualifier") renderQualifier();
  else if (state.phase === "groups") renderGroups();
  else if (state.phase === "playoffs") renderPlayoffs();
  else renderResult();
}

rollDraftPool();
render();
