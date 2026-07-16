// ---------- Game state ----------
const state = {
  phase: "draft", // draft | bracket | result
  round: 1, // 1..5 draft rounds
  lockedSlots: [], // filled slots so far
  roster: [], // drafted players (with team/year attached)
  usedTeamsInDraft: [], // avoid repeating the same team-year card within one draft
  currentPool: [], // the 3 teams shown for the current draft round
  bracket: {
    stageIndex: 0,
    stages: ["Regional Qualifier", "Champions Quarterfinal", "Champions Semifinal", "Champions Grand Final"],
    opponents: [],
    results: [], // {stage, oppLabel, won, scoreUser, scoreOpp, summary}
  },
};

const root = document.getElementById("app");

// ---------- Utilities ----------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function teamLabel(t) {
  return `${t.year} ${t.team}`;
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

// ---------- Draft ----------
function rollDraftPool() {
  const available = TEAMS.filter((t) => !state.usedTeamsInDraft.includes(teamLabel(t)));
  const pool = shuffle(available.length >= 3 ? available : TEAMS).slice(0, 3);
  state.currentPool = pool;
}

function isSelectable(player) {
  return !state.lockedSlots.includes(player.slot);
}

function selectPlayer(team, player) {
  if (!isSelectable(player)) return;
  state.roster.push({ ...player, team: team.team, year: team.year, region: team.region });
  state.lockedSlots.push(player.slot);
  state.usedTeamsInDraft.push(teamLabel(team));

  if (state.roster.length >= 5) {
    state.phase = "bracket";
    prepareBracket();
    render();
    return;
  }
  state.round += 1;
  rollDraftPool();
  render();
}

function renderDraft() {
  const remainingSlot = SLOTS.find((s) => !state.lockedSlots.includes(s));
  const teamsHtml = state.currentPool
    .map((team, tIdx) => {
      const playersHtml = team.players
        .map((p) => {
          const selectable = isSelectable(p);
          return `
            <div class="player-card ${selectable ? "selectable" : "locked"}"
                 data-team="${tIdx}" data-player="${p.name}">
              <div class="player-slot-tag">${p.slot}</div>
              <div class="player-name">${p.name}</div>
              <div class="player-roles">${p.agentRoles.join(" / ")}</div>
              <div class="player-blurb">${p.blurb}</div>
              <div class="player-traits">${p.traits.map((t) => `<span class="trait-pill">${t}</span>`).join("")}</div>
              ${selectable ? `<button class="select-btn" data-team="${tIdx}" data-player="${p.name}">SELECT</button>` : `<div class="locked-label">Slot filled</div>`}
            </div>`;
        })
        .join("");
      return `
        <div class="team-card">
          <div class="team-header">${teamLabel(team)} <span class="region-tag">${team.region}</span></div>
          <div class="player-grid">${playersHtml}</div>
        </div>`;
    })
    .join("");

  root.innerHTML = `
    <div class="draft-screen">
      <h1>Draft Your Roster</h1>
      <div class="round-indicator">Round ${state.round} of 5 &mdash; draft your <strong>${remainingSlot}</strong></div>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <div class="teams-row">${teamsHtml}</div>
    </div>`;

  root.querySelectorAll(".select-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tIdx = Number(btn.dataset.team);
      const team = state.currentPool[tIdx];
      const player = team.players.find((p) => p.name === btn.dataset.player);
      selectPlayer(team, player);
    });
  });
}

function renderRosterStrip() {
  return SLOTS.map((slot) => {
    const p = state.roster.find((r) => r.slot === slot);
    if (!p) return `<div class="roster-slot empty"><div class="slot-name">${slot}</div><div>&mdash;</div></div>`;
    return `<div class="roster-slot filled"><div class="slot-name">${slot}</div><div>${p.name}</div><div class="slot-sub">${p.year} ${p.team}</div></div>`;
  }).join("");
}

// ---------- Opponent generation ----------
function buildOpponentForStage(stageIndex) {
  const targetPower = [2, 3, 4, 5][stageIndex];
  const usedLabels = state.bracket.opponents.map((o) => teamLabel(o));
  let candidates = TEAMS.filter(
    (t) => teamPower(t) === targetPower && !usedLabels.includes(teamLabel(t))
  );
  if (candidates.length === 0) {
    candidates = TEAMS.filter((t) => !usedLabels.includes(teamLabel(t)));
  }
  if (candidates.length === 0) candidates = TEAMS;
  const pick = shuffle(candidates)[0];
  return pick;
}

function prepareBracket() {
  state.bracket.stageIndex = 0;
  state.bracket.opponents = [buildOpponentForStage(0)];
  state.bracket.results = [];
}

// ---------- Simulation engine ----------
const WIN_REWARD = 3000;
const BASE_LOSS_BONUS = 1900;
const STREAK_INCREMENT = 500;
const MAX_LOSS_BONUS = 2900;
const MAX_CREDITS = 9000;
const COST_FULL_BUY = 3900;
const COST_FORCE_BUY = 2500;

function determineBuyStatus(econ) {
  if (econ.credits >= COST_FULL_BUY) {
    econ.credits -= COST_FULL_BUY;
    return "FULL_BUY";
  } else if (econ.credits >= COST_FORCE_BUY) {
    econ.credits -= COST_FORCE_BUY;
    return "FORCE_BUY";
  }
  return "ECO_SAVE";
}

function distributeRoundFunds(econ, won) {
  if (won) {
    econ.credits += WIN_REWARD;
    econ.lossStreak = 0;
  } else {
    const bonus = Math.min(BASE_LOSS_BONUS + econ.lossStreak * STREAK_INCREMENT, MAX_LOSS_BONUS);
    econ.credits += bonus;
    econ.lossStreak += 1;
  }
  econ.credits = Math.min(econ.credits, MAX_CREDITS);
}

function economyDelta(attackerBuy, defenderBuy) {
  const tiers = { FULL_BUY: 2, FORCE_BUY: 1, PISTOL: 0, ECO_SAVE: -1 };
  const diff = tiers[attackerBuy] - tiers[defenderBuy];
  if (diff === 3) return 30;
  if (diff === 2) return 20;
  if (diff === 1) return 12;
  if (diff === -1) return -12;
  if (diff === -2) return -20;
  if (diff === -3) return -30;
  return 0;
}

// Data-driven trait rules. `side` traits are the acting side's traits for this round
// (attacker for entry-style checks); the function returns a signed delta applied to
// the attacking side's win chance, plus an optional log label.
const TRAIT_RULES = [
  {
    label: "Explosive entry",
    apply(ctx) {
      const hasEntry = ctx.attackerTraits.includes("Hyper-Aggressive Entry");
      if (!hasEntry) return 0;
      const countered = ctx.defenderTraits.some((t) =>
        ["Crossfire Specialist", "Impeccable Solo Hold", "Site Lockdown"].includes(t)
      );
      return countered ? -6 : 12;
    },
  },
  {
    label: "Info advantage",
    apply(ctx) {
      return ctx.attackerTraits.includes("Flawless Info Gathering") ? 5 : 0;
    },
  },
  {
    label: "Mid-round calling",
    apply(ctx) {
      const attHas = ctx.attackerTraits.some((t) => ["Mid-Round Master", "High-Structure Anti-Stratting"].includes(t));
      const defHas = ctx.defenderTraits.some((t) => ["Mid-Round Master", "High-Structure Anti-Stratting"].includes(t));
      if (attHas && !defHas) return 8;
      if (!attHas && defHas) return -6;
      return 0;
    },
  },
  {
    label: "Clean retake",
    apply(ctx) {
      return ctx.defenderTraits.includes("Flawless Site Retakes") ? -8 : 0;
    },
  },
  {
    label: "Anti-eco execution",
    apply(ctx) {
      if (ctx.defenderBuy === "ECO_SAVE" && ctx.attackerTraits.includes("Anti-Eco Specialist")) return 10;
      if (ctx.attackerBuy === "ECO_SAVE" && ctx.defenderTraits.includes("Anti-Eco Specialist")) return -10;
      return 0;
    },
  },
  {
    label: "Operator pick",
    apply(ctx) {
      return ctx.attackerBuy === "FULL_BUY" && ctx.attackerTraits.includes("Flawless Operator") ? 6 : 0;
    },
  },
  {
    label: "Clutch factor",
    apply(ctx) {
      let d = 0;
      if (ctx.attackerTraits.includes("Clutch Factor")) d += ctx.late ? 8 : 4;
      if (ctx.defenderTraits.includes("Clutch Factor")) d -= ctx.late ? 8 : 4;
      return d;
    },
  },
  {
    label: "Versatility",
    apply(ctx) {
      const versatileTags = ["Flex Fragger", "Space Creator", "Ultimate Agent Pool", "Utility Precision", "Veteran Composure"];
      const attCount = ctx.attackerTraits.filter((t) => versatileTags.includes(t)).length;
      const defCount = ctx.defenderTraits.filter((t) => versatileTags.includes(t)).length;
      return clamp((attCount - defCount) * 2, -6, 6);
    },
  },
];

function flattenTraits(roster) {
  return roster.flatMap((p) => p.traits);
}

function simulateMatch(userRoster, oppTeam) {
  const userTraits = flattenTraits(userRoster);
  const oppTraits = flattenTraits(oppTeam.players);

  let scoreUser = 0;
  let scoreOpp = 0;
  let round = 1;
  const userEcon = { credits: 800, lossStreak: 0 };
  const oppEcon = { credits: 800, lossStreak: 0 };
  const impact = {}; // label -> net signed contribution toward the user
  const log = [];

  while (scoreUser < 13 && scoreOpp < 13 && round <= 30) {
    if (round === 13) {
      userEcon.credits = 800; userEcon.lossStreak = 0;
      oppEcon.credits = 800; oppEcon.lossStreak = 0;
    }
    const isPistol = round === 1 || round === 13;
    const userBuy = isPistol ? "PISTOL" : determineBuyStatus(userEcon);
    const oppBuy = isPistol ? "PISTOL" : determineBuyStatus(oppEcon);

    const userAttacking = round <= 12 ? round % 2 !== 0 : round % 2 === 0;
    const attackerTraits = userAttacking ? userTraits : oppTraits;
    const defenderTraits = userAttacking ? oppTraits : userTraits;
    const attackerBuy = userAttacking ? userBuy : oppBuy;
    const defenderBuy = userAttacking ? oppBuy : userBuy;

    let attackerWinChance = 50 + economyDelta(attackerBuy, defenderBuy);
    const ctx = {
      attackerTraits, defenderTraits, attackerBuy, defenderBuy,
      late: round > 18 && Math.abs(scoreUser - scoreOpp) <= 2,
    };
    let topLabel = null;
    let topAbs = 0;
    for (const rule of TRAIT_RULES) {
      const d = rule.apply(ctx);
      if (d !== 0) {
        attackerWinChance += d;
        const towardUser = userAttacking ? d : -d;
        impact[rule.label] = (impact[rule.label] || 0) + towardUser;
        if (Math.abs(d) > topAbs) { topAbs = Math.abs(d); topLabel = rule.label; }
      }
    }
    attackerWinChance = clamp(attackerWinChance, 10, 90);

    const attackerWon = Math.random() * 100 < attackerWinChance;
    const userWonRound = userAttacking ? attackerWon : !attackerWon;

    distributeRoundFunds(userEcon, userWonRound);
    distributeRoundFunds(oppEcon, !userWonRound);

    if (userWonRound) scoreUser++; else scoreOpp++;
    log.push({ round, userWonRound, note: topLabel });
    round++;
  }

  const won = scoreUser === 13;
  const summary = buildSummary(won, scoreUser, scoreOpp, impact, oppTeam);
  return { won, scoreUser, scoreOpp, summary, log };
}

function buildSummary(won, scoreUser, scoreOpp, impact, oppTeam) {
  const entries = Object.entries(impact).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const oppLabel = teamLabel(oppTeam);
  if (entries.length === 0) {
    return won
      ? `A tight, even match — your roster edged out ${oppLabel} ${scoreUser}-${scoreOpp}.`
      : `A tight, even match — ${oppLabel} edged you out ${scoreOpp}-${scoreUser}.`;
  }
  const [topLabel, topVal] = entries[0];
  const beneficiary = topVal > 0 ? "your roster" : oppLabel;
  if (won) {
    return `Your roster took down ${oppLabel} ${scoreUser}-${scoreOpp}. ${beneficiary === "your roster" ? "Your" : oppLabel + "'s"} ${topLabel.toLowerCase()} was the deciding factor all match.`;
  }
  return `${oppLabel} eliminated your roster ${scoreOpp}-${scoreUser}. ${beneficiary === "your roster" ? "Your" : oppLabel + "'s"} ${topLabel.toLowerCase()} swung the match.`;
}

// ---------- Bracket rendering ----------
function renderBracket() {
  const stageIdx = state.bracket.stageIndex;
  const stageName = state.bracket.stages[stageIdx];
  const opponent = state.bracket.opponents[stageIdx];

  const resultsHtml = state.bracket.results
    .map((r) => `<div class="stage-result ${r.won ? "win" : "loss"}"><strong>${r.stage}:</strong> ${r.summary}</div>`)
    .join("");

  const opponentPlayersHtml = opponent.players
    .map((p) => `<div class="opp-player"><span class="player-slot-tag small">${p.slot}</span> ${p.name}</div>`)
    .join("");

  root.innerHTML = `
    <div class="bracket-screen">
      <h1>Champions Run</h1>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <div class="bracket-path">
        ${state.bracket.stages.map((s, i) => `<div class="bracket-node ${i < stageIdx ? "done" : i === stageIdx ? "active" : ""}">${s}</div>`).join("")}
      </div>
      <div class="results-log">${resultsHtml}</div>
      <div class="matchup-card">
        <div class="matchup-title">${stageName}</div>
        <div class="opponent-label">vs ${teamLabel(opponent)} <span class="region-tag">${opponent.region}</span></div>
        <div class="opp-roster">${opponentPlayersHtml}</div>
        <button id="simulate-btn" class="select-btn">SIMULATE MATCH</button>
      </div>
    </div>`;

  document.getElementById("simulate-btn").addEventListener("click", runStageMatch);
}

function runStageMatch() {
  const stageIdx = state.bracket.stageIndex;
  const stageName = state.bracket.stages[stageIdx];
  const opponent = state.bracket.opponents[stageIdx];
  const result = simulateMatch(state.roster, opponent);

  state.bracket.results.push({
    stage: stageName,
    oppLabel: teamLabel(opponent),
    won: result.won,
    scoreUser: result.scoreUser,
    scoreOpp: result.scoreOpp,
    summary: result.summary,
  });

  if (!result.won) {
    state.phase = "result";
    render();
    return;
  }

  if (stageIdx === state.bracket.stages.length - 1) {
    state.phase = "result";
    render();
    return;
  }

  state.bracket.stageIndex += 1;
  state.bracket.opponents.push(buildOpponentForStage(state.bracket.stageIndex));
  render();
}

// ---------- Result screen ----------
function renderResult() {
  const results = state.bracket.results;
  const finalWin = results.length === state.bracket.stages.length && results[results.length - 1].won;
  const resultsHtml = results
    .map((r) => `<div class="stage-result ${r.won ? "win" : "loss"}"><strong>${r.stage}</strong> (${r.scoreUser}-${r.scoreOpp} vs ${r.oppLabel}): ${r.summary}</div>`)
    .join("");

  root.innerHTML = `
    <div class="result-screen">
      <h1>${finalWin ? "🏆 Champions Winner!" : "Eliminated"}</h1>
      <div class="roster-summary">${renderRosterStrip()}</div>
      <div class="results-log">${resultsHtml}</div>
      <button id="again-btn" class="select-btn">DRAFT A NEW TEAM</button>
    </div>`;

  document.getElementById("again-btn").addEventListener("click", () => {
    state.phase = "draft";
    state.round = 1;
    state.lockedSlots = [];
    state.roster = [];
    state.usedTeamsInDraft = [];
    rollDraftPool();
    render();
  });
}

// ---------- Router ----------
function render() {
  if (state.phase === "draft") renderDraft();
  else if (state.phase === "bracket") renderBracket();
  else renderResult();
}

rollDraftPool();
render();
