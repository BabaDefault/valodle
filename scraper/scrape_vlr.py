"""One-time scraper: builds data.js (all tier-1 VCT team-year rosters) from vlr.gg.

Usage:  python3 scrape_vlr.py [--out ../data.js]

Fetches event stats pages for every VCT league season (and the 2021/2022
pre-franchise regional Challengers events), groups players by team, pulls
player headshots and team logos, assigns draft slots (IGL/Entry/Initiator/
Flex/Anchor) from agent usage, and derives sim traits from performance stats.

All HTTP responses are cached on disk, so re-runs are cheap.
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.request

CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) valodle-roster-builder (hobby project)"
DELAY = 0.6

# (event_id, year, region) — order matters: the first event that yields a
# given team-year wins; internationals are listed last per year as catch-alls.
EVENTS = [
    # 2021 regional stage 3 + Champions as catch-all
    (578, 2021, "NA"), (547, 2021, "EMEA"), (595, 2021, "KR"),
    (540, 2021, "JP"), (536, 2021, "BR"), (449, 2021, "INTL"),
    # 2022 regional stage 2 + Champions as catch-all
    (800, 2022, "NA"), (984, 2022, "EMEA"), (998, 2022, "KR"),
    (1013, 2022, "JP"), (911, 2022, "BR"), (1063, 2022, "APAC"),
    (983, 2022, "LATAM"), (988, 2022, "LATAM"), (1015, 2022, "INTL"),
    # 2023 franchise leagues + China qualifier
    (1189, 2023, "Americas"), (1190, 2023, "EMEA"),
    (1191, 2023, "Pacific"), (1664, 2023, "CN"),
    # 2024 stage 1 (2005 verified against its title at fetch time)
    (2004, 2024, "Americas"), (1998, 2024, "EMEA"),
    (2005, 2024, "Pacific"), (2006, 2024, "CN"),
    # 2025 stage 2
    (2501, 2025, "Americas"), (2498, 2025, "EMEA"),
    (2500, 2025, "Pacific"), (2499, 2025, "CN"),
    # 2026: data cutoff is Masters London 2026 — stage 1 leagues (the last
    # complete split before London), then kickoffs and both Masters as
    # catch-alls. Stage 2 (post-London) is deliberately excluded.
    (2860, 2026, "Americas"), (2863, 2026, "EMEA"),
    (2775, 2026, "Pacific"), (2864, 2026, "CN"),
    (2682, 2026, "Americas"), (2684, 2026, "EMEA"),
    (2683, 2026, "Pacific"), (2685, 2026, "CN"),
    (2765, 2026, "INTL"),   # Masters London 2026
    (2760, 2026, "INTL"),   # Masters Santiago 2026
]

AGENT_CLASS = {
    "jett": "Duelist", "raze": "Duelist", "reyna": "Duelist", "neon": "Duelist",
    "phoenix": "Duelist", "yoru": "Duelist", "iso": "Duelist", "waylay": "Duelist",
    "sova": "Initiator", "skye": "Initiator", "breach": "Initiator",
    "kayo": "Initiator", "fade": "Initiator", "gekko": "Initiator", "tejo": "Initiator",
    "omen": "Controller", "astra": "Controller", "brimstone": "Controller",
    "viper": "Controller", "harbor": "Controller", "clove": "Controller",
    "killjoy": "Sentinel", "cypher": "Sentinel", "sage": "Sentinel",
    "chamber": "Sentinel", "deadlock": "Sentinel", "vyse": "Sentinel",
}

# Known in-game leaders by vlr player slug (best effort; the fallback
# heuristic covers everyone else).
KNOWN_IGLS = {
    "fns", "shahzam", "boaster", "stax", "saadhak", "boostio", "valyn",
    "munchkin", "vanity", "steel", "dephh", "redgar", "sgares", "glaive",
    "pancada", "nobody", "benkai", "sscary", "d4v41", "bang", "happy",
    "koldamenta", "verno", "solo", "esy", "juicy", "havoc", "olde",
    "kingg", "onur", "mojj", "meiy", "anthem", "crow", "melser", "hazed",
    "aylen", "sacy", "enzo", "seoldam", "ban", "swerl", "life", "netrix",
}

# For teams first seen at an international event, map the org's HQ country
# (from their vlr team page) to a VCT region label.
COUNTRY_REGION = {
    "United States": "NA", "Canada": "NA",
    "Brazil": "BR",
    "Argentina": "LATAM", "Chile": "LATAM", "Mexico": "LATAM", "Peru": "LATAM",
    "Colombia": "LATAM",
    "South Korea": "KR", "Korea": "KR", "Japan": "JP",
    "Thailand": "APAC", "Singapore": "APAC", "Philippines": "APAC",
    "Indonesia": "APAC", "Malaysia": "APAC", "India": "APAC", "Vietnam": "APAC",
    "Australia": "APAC", "Hong Kong": "APAC", "Taiwan": "APAC",
    "China": "CN",
    "United Kingdom": "EMEA", "France": "EMEA", "Germany": "EMEA",
    "Spain": "EMEA", "Turkey": "EMEA", "Russia": "EMEA", "Ukraine": "EMEA",
    "Poland": "EMEA", "Sweden": "EMEA", "Denmark": "EMEA", "Finland": "EMEA",
    "Norway": "EMEA", "Netherlands": "EMEA", "Belgium": "EMEA", "Italy": "EMEA",
    "Portugal": "EMEA", "Czech Republic": "EMEA", "Serbia": "EMEA",
    "Croatia": "EMEA", "Estonia": "EMEA", "Kazakhstan": "EMEA", "Europe": "EMEA",
}

# Iconic team-years get a manual hidden power tier (1..5, default computed).
MANUAL_TIERS = {
    "Sentinels-2021": 5, "Gambit Esports-2021": 5, "Acend-2021": 5,
    "Team Envy-2021": 4, "Vision Strikers-2021": 4, "Crazy Raccoon-2021": 3,
    "LOUD-2022": 5, "OpTic Gaming-2022": 5, "FunPlus Phoenix-2022": 4,
    "DRX-2022": 4, "Paper Rex-2022": 4, "XSET-2022": 4, "FNATIC-2022": 4,
    "FNATIC-2023": 5, "Evil Geniuses-2023": 5, "Paper Rex-2023": 4,
    "LOUD-2023": 4, "DRX-2023": 4, "Team Liquid-2023": 3,
    "EDward Gaming-2024": 5, "Team Heretics-2024": 4, "Gen.G-2024": 4,
    "Sentinels-2024": 4, "Trace Esports-2024": 3, "G2 Esports-2024": 4,
    "T1-2024": 4, "Paper Rex-2024": 4, "Team Vitality-2025": 4,
    "G2 Esports-2025": 4, "FNATIC-2025": 4, "Paper Rex-2025": 5,
    "NRG-2025": 4, "Rex Regum Qeon-2025": 3, "EDward Gaming-2025": 4,
}


def log(msg):
    print(msg, flush=True)


def fetch(url, cache_key):
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, re.sub(r"[^a-zA-Z0-9._-]", "_", cache_key) + ".html")
    if os.path.exists(path) and os.path.getsize(path) > 500:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            html = resp.read().decode("utf-8", errors="replace")
    except Exception as e:
        log(f"  !! fetch failed {url}: {e}")
        return ""
    time.sleep(DELAY)
    if len(html) > 500:
        with open(path, "w", encoding="utf-8") as f:
            f.write(html)
    return html


def flat(html):
    return re.sub(r"[\n\t\r]", "", html)


def parse_event_title(html):
    m = re.search(r"<title>\s*([^|<]+?)\s*[:|]?\s*(?:Brackets[^|<]*)?\|", flat(html))
    return m.group(1).strip() if m else "?"


def parse_stats_rows(html):
    """Yield dicts per player row from an event stats page."""
    body = flat(html)
    rows = re.findall(r"<tr>(.*?)</tr>", body)
    out = []
    for row in rows:
        pm = re.search(r'href="/player/(\d+)/([a-z0-9-]+)"', row)
        if not pm:
            continue
        name_m = re.search(r'st-pl-name[^>]*>([^<]+)<', row)
        abbrev_m = re.search(r'st-pl-country">([^<]+)<', row)
        if not name_m or not abbrev_m:
            continue
        agents = re.findall(r'agents/([a-z0-9]+)\.png(?:.*?st-agent-n">(\d+)%)?', row)
        # pair each agent with usage % (missing % -> split evenly later)
        agent_usage = []
        for ag, pct in agents:
            if ag in AGENT_CLASS:
                agent_usage.append((ag, int(pct) if pct else 0))

        def col(name, cast=float, default=0.0):
            # Bounded: stay inside the <td> tag's own attributes, then at most
            # one wrapping <a ...> (the kmax column links to a match), then the
            # number. No dangling [^>]* after the capture — that let the old
            # version's greedy backtracking jump across tag boundaries and
            # grab an unrelated digit run from much later in the row.
            m = re.search(r'data-col="%s"[^>]*>(?:<a[^>]*>)?([\d.]+)' % name, row)
            try:
                return cast(m.group(1)) if m else default
            except ValueError:
                return default

        clp_m = re.search(r'data-col="clp"[^>]*>(\d+)%', row)
        kast_m = re.search(r'data-col="kast"[^>]*>(\d+)%', row)
        out.append({
            "pid": int(pm.group(1)),
            "slug": pm.group(2),
            "name": name_m.group(1).strip(),
            "abbrev": abbrev_m.group(1).strip(),
            "agents": agent_usage,
            "maps": col("maps", int, 0),
            "rating": col("rating2", float, 0.0) or col("rating", float, 1.0),
            "acs": col("acs", float, 0.0),
            "fkpr": col("fbpr", float, 0.0),
            "fdpr": col("fdpr", float, 0.0),
            "apr": col("apr", float, 0.0),
            "kast": int(kast_m.group(1)) if kast_m else 70,
            "clp": int(clp_m.group(1)) if clp_m else 0,
        })
    return out


def parse_event_team_ids(event_id, slug_html_pages):
    """Official participants only: the event-team-name modules. Grabbing every
    /team/ link would sweep in open-qualifier teams from match listings."""
    ids = set()
    for html in slug_html_pages:
        for tid, tslug in re.findall(
                r'event-team-name"[^>]*href="/team/(\d+)/([a-z0-9-]+)"', flat(html)):
            ids.add((int(tid), tslug))
    return ids


def parse_team_page(html):
    body = flat(html)
    name_m = re.search(r'team-header-name">\s*<h1[^>]*>([^<]+)</h1>', body)
    tag_m = re.search(r'team-header-tag">([^<]+)</h2>', body)
    logo_m = re.search(r'team-header-logo">\s*<div>\s*<img src="([^"]+)"', body)
    country_m = re.search(r'team-header-country">\s*<i[^>]*></i>([^<]+)<', body)
    logo = logo_m.group(1) if logo_m else ""
    if logo.startswith("//"):
        logo = "https:" + logo
    if "vlr.png" in logo or "/img/base/" in logo:
        logo = ""
    return {
        "name": name_m.group(1).strip() if name_m else None,
        "tag": tag_m.group(1).strip() if tag_m else "",
        "logo": logo,
        "country": country_m.group(1).strip() if country_m else "",
    }


def parse_player_page(html):
    body = flat(html)
    img_m = re.search(r'player-header.{0,400}?<img src="([^"]+)"', body)
    photo = img_m.group(1) if img_m else ""
    if photo.startswith("//"):
        photo = "https:" + photo
    if "/img/base/" in photo or "sil.png" in photo:
        photo = ""
    real_m = re.search(r'player-real-name[^>]*>([^<]+)<', body)
    country_m = re.search(r'ge-text-light[^>]*>\s*<i class="flag ([a-z- ]+)"', body)
    return {
        "photo": photo,
        "realName": real_m.group(1).strip() if real_m else "",
        "flag": (country_m.group(1).replace("flag", "").replace("mod-", "").strip()
                 if country_m else ""),
    }


def role_shares(agent_usage):
    shares = {"Duelist": 0.0, "Initiator": 0.0, "Controller": 0.0, "Sentinel": 0.0}
    total = sum(p for _, p in agent_usage)
    if total == 0 and agent_usage:
        even = 100.0 / len(agent_usage)
        agent_usage = [(a, even) for a, _ in agent_usage]
        total = 100.0
    for ag, pct in agent_usage:
        shares[AGENT_CLASS[ag]] += pct
    if total > 0:
        for k in shares:
            shares[k] = shares[k] / total * 100.0
    return shares


def assign_slots(players):
    """players: list of stat dicts (exactly 5). Returns slug->slot."""
    remaining = list(players)
    slots = {}

    def take(player, slot):
        slots[player["slug"]] = slot
        remaining.remove(player)

    # IGL: known list first, else lowest fragging profile
    igl = next((p for p in remaining if p["slug"] in KNOWN_IGLS), None)
    if igl is None:
        igl = min(remaining, key=lambda p: p["rating"] * 0.7 + p["fkpr"] * 2)
    take(igl, "IGL")

    def share(p, cls):
        return role_shares(p["agents"])[cls]

    entry = max(remaining, key=lambda p: share(p, "Duelist") + p["fkpr"] * 100)
    take(entry, "Entry")
    anchor = max(remaining, key=lambda p: share(p, "Sentinel") * 1.2 + share(p, "Controller"))
    take(anchor, "Anchor")
    init = max(remaining, key=lambda p: share(p, "Initiator"))
    take(init, "Initiator")
    take(remaining[0], "Flex")
    return slots


def agent_roles_label(shares):
    ranked = sorted(shares.items(), key=lambda kv: -kv[1])
    return [cls for cls, pct in ranked if pct >= 25][:2] or [ranked[0][0]]


def derive_traits(p, slot, shares):
    traits = []
    if slot == "IGL":
        traits.append("Mid-Round Master")
        if p["rating"] >= 1.05:
            traits.append("Fragging IGL")
        else:
            traits.append("High-Structure Anti-Stratting")
    if slot == "Entry" or (shares["Duelist"] >= 45 and p["fkpr"] >= 0.14):
        traits.append("Hyper-Aggressive Entry")
    if p["fkpr"] >= 0.18:
        traits.append("First Blood Specialist")
    if p["rating"] >= 1.18:
        traits.append("Highlight Reel Ops")
    elif p["rating"] >= 1.08:
        traits.append("Star Fragger")
    if p["clp"] >= 20:
        traits.append("Clutch Factor")
    if slot == "Initiator" or (shares["Initiator"] >= 50 and p["apr"] >= 0.25):
        traits.append("Flawless Info Gathering")
    if shares["Sentinel"] >= 45:
        traits.append("Site Lockdown")
        if p["clp"] >= 15:
            traits.append("Impeccable Solo Hold")
    if shares["Controller"] >= 45:
        traits.append("Utility Precision")
    if slot == "Flex":
        traits.append("Flex Fragger")
    if len(p["agents"]) >= 5:
        traits.append("Ultimate Agent Pool")
    if p["kast"] >= 76 and slot in ("Flex", "Anchor"):
        traits.append("Flawless Site Retakes")
    if p["fkpr"] >= 0.15 and slot in ("Entry", "Flex"):
        traits.append("Space Creator")
    # dedupe, keep order, cap at 4 so cards stay readable
    seen, out = set(), []
    for t in traits:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out[:4]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data.js"))
    args = ap.parse_args()

    teams_out = []          # final team-year entries
    seen_team_years = set() # "TeamName-year"
    player_cache = {}       # pid -> parsed player page
    team_page_cache = {}    # tid -> parsed team page
    unmatched = []

    for event_id, year, region in EVENTS:
        base = fetch(f"https://www.vlr.gg/event/{event_id}/e", f"event_{event_id}")
        if not base:
            continue
        title = parse_event_title(base)
        log(f"== event {event_id} [{year} {region}] {title}")

        stats_html = fetch(f"https://www.vlr.gg/event/stats/{event_id}/e", f"stats_{event_id}")
        rows = parse_stats_rows(stats_html)
        if not rows:
            log("  !! no stats rows, skipping event")
            continue

        # collect team ids from overview + subpages
        pages = [base]
        subpaths = set(re.findall(r'href="(/event/%d/[a-z0-9-]+/[a-z0-9-]+)"' % event_id, flat(base)))
        # skip open-qualifier tabs: they list a hundred amateur teams apiece
        subpaths = [sp for sp in subpaths if not re.search(r"qualifier|showmatch", sp)]
        for sp in subpaths[:4]:
            pages.append(fetch("https://www.vlr.gg" + sp, "sub_" + sp.replace("/", "_")))
        team_ids = parse_event_team_ids(event_id, pages)

        tag_to_team = {}
        for tid, tslug in team_ids:
            if tid not in team_page_cache:
                thtml = fetch(f"https://www.vlr.gg/team/{tid}/{tslug}", f"team_{tid}")
                team_page_cache[tid] = parse_team_page(thtml) if thtml else None
            info = team_page_cache[tid]
            if info and info["name"]:
                tag_to_team[info["tag"].upper()] = (tid, info)
                # also key by name prefix as fallback
                tag_to_team.setdefault(re.sub(r"[^A-Z0-9]", "", info["name"].upper())[:4], (tid, info))

        # group stats rows by abbrev
        by_team = {}
        for r in rows:
            by_team.setdefault(r["abbrev"].upper(), []).append(r)

        for abbrev, plist in by_team.items():
            match = tag_to_team.get(abbrev)
            if not match:
                match = tag_to_team.get(re.sub(r"[^A-Z0-9]", "", abbrev)[:4])
            if not match:
                unmatched.append(f"{event_id}:{abbrev}")
                continue
            tid, info = match
            key = f"{info['name']}-{year}"
            if key in seen_team_years:
                continue
            plist.sort(key=lambda p: -p["maps"])
            top5 = plist[:5]
            if len(top5) < 5 or top5[4]["maps"] == 0:
                continue
            seen_team_years.add(key)

            slots = assign_slots(top5)
            roster = []
            for p in top5:
                if p["pid"] not in player_cache:
                    phtml = fetch(f"https://www.vlr.gg/player/{p['pid']}/{p['slug']}", f"player_{p['pid']}")
                    player_cache[p["pid"]] = parse_player_page(phtml) if phtml else {"photo": "", "realName": "", "flag": ""}
                pinfo = player_cache[p["pid"]]
                shares = role_shares(p["agents"])
                slot = slots[p["slug"]]
                roster.append({
                    "name": p["name"],
                    "slot": slot,
                    "agentRoles": agent_roles_label(shares),
                    "traits": derive_traits(p, slot, shares),
                    "photo": pinfo["photo"],
                    "realName": pinfo["realName"],
                    "country": pinfo["flag"],
                    "agents": [a for a, _ in sorted(p["agents"], key=lambda x: -x[1])[:3]],
                    # hidden strength score (never rendered) so a user-drafted
                    # 5-stack can be scored on the same footing as real teams
                    "power": round(p["rating"], 3),
                })

            teams_out.append({
                "team": info["name"],
                "year": year,
                "region": (region if region != "INTL"
                           else COUNTRY_REGION.get(info["country"], info["country"] or "INTL")),
                "logo": info["logo"],
                "_manualKey": key,
                "players": roster,
            })
        log(f"  -> total teams so far: {len(teams_out)}")

    # Percentile-bucket tiers from each team's average player power, instead of
    # fixed rating thresholds (which put 90% of teams in one bucket — vlr.gg's
    # rating2 barely spreads out once you average a full roster). Manual
    # overrides for iconic team-years still win.
    def avg_power(t):
        return sum(p["power"] for p in t["players"]) / len(t["players"])

    powers = sorted(avg_power(t) for t in teams_out)

    def percentile(p):
        idx = clamp_idx(int(p / 100 * len(powers)), 0, len(powers) - 1)
        return powers[idx]

    def clamp_idx(i, lo, hi):
        return max(lo, min(hi, i))

    cutoffs = [percentile(10), percentile(35), percentile(70), percentile(90)]

    def bucket(power):
        if power <= cutoffs[0]:
            return 1
        if power <= cutoffs[1]:
            return 2
        if power <= cutoffs[2]:
            return 3
        if power <= cutoffs[3]:
            return 4
        return 5

    for t in teams_out:
        t["tier"] = MANUAL_TIERS.get(t.pop("_manualKey"), bucket(avg_power(t)))

    log(f"tier cutoffs (power @ 10/35/70/90th pct): {cutoffs}")
    from collections import Counter
    log(f"tier distribution: {dict(sorted(Counter(t['tier'] for t in teams_out).items()))}")

    teams_out.sort(key=lambda t: (t["year"], t["region"], t["team"]))
    out_path = os.path.abspath(args.out)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("// Generated by scraper/scrape_vlr.py from vlr.gg — do not edit by hand.\n")
        f.write("// Regenerate with: python3 scraper/scrape_vlr.py\n")
        f.write("const SLOTS = [\"IGL\", \"Entry\", \"Initiator\", \"Flex\", \"Anchor\"];\n")
        f.write("// Percentile cutoffs (10th/35th/70th/90th) on player `power` used to bucket\n")
        f.write("// team tiers 1-5. game.js reuses these to score a user-drafted 5-stack on\n")
        f.write("// the same scale, since `power` is per-player and never rendered.\n")
        f.write(f"const POWER_TIER_CUTOFFS = {json.dumps(cutoffs)};\n")
        f.write("const TEAMS = ")
        f.write(json.dumps(teams_out, ensure_ascii=False, indent=1))
        f.write(";\n")

    log(f"\nDONE: {len(teams_out)} team-years, {len(player_cache)} unique players -> {out_path}")
    if unmatched:
        log(f"unmatched team abbrevs ({len(unmatched)}): {', '.join(unmatched[:40])}")


if __name__ == "__main__":
    main()
