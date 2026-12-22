# Highlight ranking research notes

> **Status:** research/feature catalogue kept for reference. It is partially superseded by [`highlight-recommendation-design.md`](highlight-recommendation-design.md), which is the agreed implementation design. This document remains useful for feature ideas, external references and the `bullet_damage` investigation; do not implement its additive scoring model literally.

I would approach this as a **highlight recommendation and ranking engine**, with the goal of reducing perhaps 1,000–1,250 individual kills across ten matches to a shortlist of 30–60 moments worth reviewing.

The distinction that matters is that a good fragmovie moment isn't necessarily a statistically impressive kill. It can be:

- A mechanically impressive shot.
- A fast sequence of kills.
- A difficult situation that the player wins.
- An unusual combination of circumstances.
- A funny, unexpected or chaotic interaction.
- A moment that becomes interesting when viewed in the context of the preceding 10–20 seconds.

I'd build the system around several independent dimensions, calculate features for every kill and relevant sequence, and then rank the results using a configurable scoring model.

I would also avoid making headshot percentage, kill count or raw reaction time the primary ranking criteria. Those are useful supporting features, but they don't adequately describe the difficulty or visual appeal of a moment.

## 1. The feature categories I'd build

I'd divide the system into seven categories. They capture different reasons why somebody might want to watch a particular moment.

| Category                   | What it identifies                                                           | Priority    |
| -------------------------- | ---------------------------------------------------------------------------- | ----------- |
| Mechanical execution       | Flicks, one-taps, fast target acquisition, spray transfers                   | Very high   |
| Kill sequences             | Rapid doubles, triples, aces, consecutive engagements                        | Very high   |
| Clutch and pressure        | 1vX, low-HP wins, retakes, difficult defuses                                 | Very high   |
| Round impact               | Opening kills, trades, round-winning kills, major win-probability swings     | High        |
| Unfavourable circumstances | Eco kills, weapon disadvantages, outnumbered engagements                     | High        |
| Utility and teamplay       | Flash-assisted kills, smoke plays, coordinated executions                    | Medium–high |
| Unexpected / funny events  | Zeus kills, knife kills, grenade accidents, team kills, spectacular failures | Medium–high |

These should be independent classifications. A kill can belong to four categories simultaneously.

For example, a kill might be:

- A first-shot headshot.
- A 35-degree flick.
- A 1v3 clutch.
- A round-winning kill.
- Performed with a Deagle against an AK.

That is a much stronger candidate than a generic headshot.

There is also a useful distinction between the _individual kill_ and the _moment_. I'd retain both. An individual kill might be extraordinary, while a sequence of otherwise ordinary kills might be worth watching together.

---

# 2. Mechanical execution: finding the genuinely impressive shots

This is probably the most important category for your intended use.

The goal is to distinguish a routine kill from a particularly impressive mechanical performance.

### A. Flick magnitude

Measure the angular displacement of the player's view before the shot.

Useful measurements:

| Metric                     | What it tells you                                  |
| -------------------------- | -------------------------------------------------- |
| Total angular displacement | How far the player moved their aim                 |
| Maximum angular velocity   | How quickly they moved their crosshair             |
| Angular acceleration       | How abruptly they changed direction                |
| Time to settle             | How long it took to stabilize on the target        |
| Final angular error        | How close the crosshair was to the target          |
| Initial angular error      | How far away the crosshair was before the movement |

I wouldn't simply award points for a large angular displacement.

A 60-degree movement that occurs while looking around is not a flick.

A 35-degree movement followed by an immediate headshot is much more interesting.

I'd combine at least three measurements:

1. The target's angular position when it becomes visible.
2. The player's angular movement after that point.
3. The angular error when the first shot is fired.

This helps distinguish actual target acquisition from random camera movement.

Suggested classifications:

- Micro-adjustment: under 5°.
- Small correction: 5–15°.
- Significant flick: 15–30°.
- Large flick: 30–50°.
- Extreme flick: above 50°.

These are initial buckets for experimentation, not universal skill thresholds.

### B. First-shot quality

I would implement several separate identifiers:

| Identifier          | Definition                                           |
| ------------------- | ---------------------------------------------------- |
| First-shot hit      | First shot in an engagement damages the enemy        |
| First-shot headshot | First shot hits the head                             |
| First-shot kill     | First shot kills the enemy                           |
| One-tap             | Exactly one bullet fired at that target before death |
| Two-bullet kill     | Two bullets required to kill                         |
| First-burst kill    | Kill within the first short firing burst             |
| Immediate follow-up | Second opponent killed shortly after the first       |

Don't conflate first-shot accuracy with first-shot kills.

SCOPE.GG explicitly separates first-bullet accuracy from first-shot kills and defines TTK separately. It also warns that TTK is influenced by weapon, distance and opponent condition, rather than representing pure reaction time. That's a distinction worth preserving in your implementation. [SCOPE.GG](https://scope.gg/methodology/?utm_source=chatgpt.com)

For highlight extraction, I'd particularly prioritize first-shot headshots and one-taps when combined with a difficult target acquisition.

A first-shot headshot on an enemy standing still 10 metres away isn't necessarily remarkable.

A first-shot headshot on an enemy peeking from a long angle while the player is moving is much more interesting.

### C. Spray transfers

This deserves its own detector.

A spray transfer occurs when the player transitions between opponents during a continuous firing sequence.

Identify:

- Number of opponents killed during one firing sequence.
- Number of bullets fired.
- Time between kills.
- View-angle displacement between targets.
- Whether the weapon continued firing throughout the transition.
- Whether the kills were headshots.
- Whether the player took damage during the sequence.

Example:

```text
AK-47 SPRAY TRANSFER

Player A:
  Kill 1: 12:45:100
  Kill 2: 12:45:420
  Kill 3: 12:46:050

  Total kills: 3
  Sequence duration: 950 ms
  Bullets fired: 8
  Headshots: 2
  Target transitions: 2
```

This is exactly the type of moment that a simple multikill counter misses.

### D. Movement difficulty

Movement is another useful dimension.

Record the player's movement state at the shot:

- Stationary.
- Counter-strafing.
- Running.
- Crouching.
- Jumping.
- Falling.
- Landing.
- Moving laterally while firing.

Combine that with weapon-specific accuracy expectations.

For example:

An airborne AWP kill is more interesting than an ordinary stationary AWP kill. A moving Deagle headshot at long range is also a good candidate.

However, don't award points just because someone was moving. The interesting part is successfully landing a difficult shot under those conditions.

### E. Kill distance

Distance is a useful modifier, not a standalone highlight.

I'd introduce weapon-dependent distance thresholds.

For example:

- AWP: very long-range shots.
- AK/M4: long-range headshots.
- Deagle: long-range first-shot kills.
- Shotguns: unusually long-range kills.
- SMGs: kills outside their typical effective engagement range.

A Deagle headshot from 40 metres deserves more attention than a normal close-range Deagle kill.

---

# 3. Kill sequences: probably the easiest major improvement

You already have multikill detection. I'd make it considerably more granular.

Instead of simply detecting how many kills happened during a round, calculate the actual temporal structure.

### A. Kill intervals

For every player's consecutive kills, calculate:

- Time between kill 1 and kill 2.
- Time between kill 2 and kill 3.
- Time between kill 3 and kill 4.
- Total duration of the entire sequence.
- Maximum gap between consecutive kills.
- Whether the player received damage between kills.
- Whether the player changed weapons.

I'd use multiple time windows rather than one arbitrary threshold.

| Pattern                  | Classification        |
| ------------------------ | --------------------- |
| 2 kills under 500 ms     | Extremely fast double |
| 2 kills under 1 second   | Fast double           |
| 3 kills under 2 seconds  | Rapid triple          |
| 3 kills under 4 seconds  | Fast triple           |
| 4 kills under 5 seconds  | Rapid 4K              |
| 5 kills under 10 seconds | Rapid ace             |

Again, these are starting thresholds.

A 2K in 400 ms can be more visually impressive than an ace spread over 40 seconds.

### B. Consecutive engagements

This is slightly different from kill intervals.

Imagine:

1. Player kills an opponent at long range.
2. Immediately turns around.
3. Wins a second duel.
4. Pushes into a third opponent.
5. Finishes them with a low-health Deagle shot.

This should be recognized as one sequence.

I'd calculate a few things:

- Number of distinct engagements.
- Total sequence duration.
- Time between engagements.
- Total damage sustained.
- Health remaining at the final kill.
- Total number of opponents eliminated.
- Total angular movement across engagements.

This catches the action-packed moments that are especially useful for fragmovies.

### C. Kill under pressure

A kill becomes more interesting when the player is actively being threatened.

Potential signals:

- Player has less than 30 HP.
- Player takes damage shortly before the kill.
- Multiple enemies are simultaneously engaging them.
- Player survives an exchange with very little health.
- Player kills an opponent while another enemy is shooting at them.
- Player wins a duel while blinded.
- Player eliminates an opponent while the bomb is close to exploding.

I'd make low-health thresholds configurable:

| Health remaining | Tag            |
| ---------------- | -------------- |
| 75–100           | Normal         |
| 50–74            | Under pressure |
| 25–49            | Low HP         |
| 1–24             | Critical HP    |

A 3K with 12 HP remaining is a very attractive highlight candidate.

---

# 4. Clutch detection: more than simply identifying 1vX

This is where I'd invest a considerable amount of effort.

A clutch is one of the most recognizable highlight categories in Counter-Strike, but a basic 1vX detector misses a lot of important context.

A 1v2 is not necessarily more impressive than a 1v3. A 1v2 with an active bomb and seconds remaining might be much harder than a 1v3 with plenty of time.

HLTV has discussed this problem in its analysis of clutch statistics. It explicitly distinguishes the difficulty of 1vX situations and proposes weighting wins by opponent count rather than simply counting clutches. It also highlights the importance of sample sizes when evaluating clutch percentages. [HLTV.org](https://www.hltv.org/news/35531/using-clutch-stats-effectively?utm_source=chatgpt.com)

For your purpose, we can take this considerably further.

## A. Clutch identification

A clutch starts when a player becomes the last surviving member of their team while at least one opponent remains alive.

Track the following state transitions:

```text
5v5
 |
 v
4v5
 |
 v
3v5
 |
 v
2v5
 |
 v
1v5  <-- clutch begins
 |
 v
1v4
 |
 v
1v3
 |
 v
1v2
 |
 v
1v1
 |
 v
Round outcome
```

For every clutch, record:

| Metric                         | Importance |
| ------------------------------ | ---------- |
| Initial opponent count         | Very high  |
| Opponents killed during clutch | Very high  |
| Initial health                 | High       |
| Final health                   | High       |
| Time remaining                 | Very high  |
| Bomb planted?                  | Very high  |
| Bomb time remaining            | Very high  |
| Player has defuse kit?         | High       |
| Enemy equipment                | High       |
| Clutch weapon                  | High       |
| Utility remaining              | Medium     |
| Clutch duration                | Medium     |
| Round won/lost                 | Very high  |

I'd also preserve the entire clutch timeline, not just its start and end.

For example, a player who kills three opponents and loses the final 1v1 should still appear as a strong candidate.

A clutch doesn't have to be won to be entertaining.

## B. Bomb context

This is one of the more important additions.

Track:

- Was the bomb planted when the clutch started?
- Which bombsite?
- How much time was left until detonation?
- How much time remained on the round clock?
- Was the player attacking or defending?
- Did they have a defuse kit?
- How many enemies were protecting the bomb?
- Did the player need to kill the remaining opponents or could they win through a defuse?
- Was there enough time to complete a defuse?

I'd particularly prioritize:

**Retake clutches:** CT player against multiple Ts after the bomb has been planted.

**Post-plant clutches:** T player defending the bomb against multiple CTs.

**Last-second defuses:** A successful defuse with a very small margin.

**Bomb-pressure kills:** Player wins an important duel with only seconds remaining before detonation.

**Last-second eliminations:** Player eliminates the final opponent just before the bomb explodes or the round expires.

These events can be ranked using actual time remaining rather than a generic clutch bonus.

## C. Clutch difficulty

This is where I'd combine multiple factors.

Consider two hypothetical scenarios:

**Scenario A**

- 1v3.
- Bomb not planted.
- Full health.
- AK-47.
- Three enemies with pistols.
- 60 seconds remaining.

**Scenario B**

- 1v2.
- Bomb planted.
- 18 HP.
- Deagle.
- Two opponents with rifles.
- 12 seconds until detonation.
- No defuse kit.

Scenario B could be substantially more difficult despite having fewer opponents.

I'd create a `clutch_difficulty` score using:

1. Opponent advantage.
2. Bomb state and timing.
3. Player health disadvantage.
4. Weapon disadvantage.
5. Equipment disadvantage.
6. Utility disadvantage.
7. Actual round-win probability at clutch initiation.

The last factor is particularly interesting.

## D. Round win probability: one of the strongest metrics you can add

I'd seriously consider incorporating **Win Probability Added (WPA)**.

Awpy has a fairly sophisticated implementation of round-win probability for CS2. Its model considers:

- Map and round phase.
- Number of living players.
- Combined team health.
- Armor and helmets.
- Available weapons.
- Equipment value.
- Available grenades.
- Defuse kits.
- Bombsite.
- Distance to the bomb.
- Remaining bomb/round time.

It then measures changes in the estimated probability of winning the round. [awpy.readthedocs.io](https://awpy.readthedocs.io/en/latest/win-prob.html?utm_source=chatgpt.com)

For example:

```text
CLUTCH ANALYSIS

Before kill:
  CT win probability: 12%

After kill:
  CT win probability: 38%

Win probability added: +26 percentage points
```

These are illustrative numbers.

A kill that changes the situation from 1v3 to 1v2 might be much more consequential than a kill that changes 5v4 to 5v3.

WPA helps quantify that difference.

Awpy also attributes probability changes to players and separates damage, trade, flash and bomb contributions. That's particularly useful because the player who creates the opportunity isn't necessarily the player who gets the final kill. [awpy.readthedocs.io](https://awpy.readthedocs.io/en/latest/win-prob.html?utm_source=chatgpt.com)

**My suggestion:** Keep WPA as a separate `round_impact` feature rather than incorporating it directly into mechanical execution.

A spectacular kill in a round that's already effectively won can still be a fantastic fragmovie moment. A relatively ordinary kill that saves a desperate retake might be an excellent competitive highlight but not particularly impressive mechanically.

You want both to be discoverable.

---

# 5. Situational difficulty: identifying kills that are harder than they look

I'd introduce a general `engagement_difficulty` calculation.

This evaluates the circumstances surrounding an individual engagement, independently of whether it happened during a formal clutch.

Some particularly interesting signals:

| Signal                  | Example                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| Health disadvantage     | Winning a duel with 15 HP                                        |
| Weapon disadvantage     | Deagle against AK                                                |
| Economic disadvantage   | Winning against a full buy with an eco weapon                    |
| Numerical disadvantage  | Fighting two enemies simultaneously                              |
| Range disadvantage      | SMG killing an opponent at long range                            |
| Visibility disadvantage | Shooting through smoke                                           |
| Blindness               | Getting a kill while flashed                                     |
| Movement disadvantage   | Hitting a difficult shot while airborne                          |
| Target difficulty       | Hitting a rapidly moving opponent                                |
| Aim disadvantage        | Having to make a substantial adjustment before shooting          |
| Crossfire               | Surviving an engagement against enemies holding different angles |

One particularly useful feature would be **enemy engagement density**.

For each player's kill, calculate how many opponents were:

- Alive.
- Within a certain radius.
- Within the player's field of view.
- Actually visible.
- Able to potentially engage the player.

This helps distinguish a standard isolated duel from a situation where someone is fighting multiple opponents simultaneously.

For example:

```text
Player A kills Player B

At engagement:
  Enemies alive: 4
  Enemies within 1500 units: 3
  Enemies visible: 2
  Enemies aiming towards player: 1
  Player health: 34
  Player weapon: AK-47
```

This could become a very useful highlight modifier.

I'd be careful with proximity alone, though. Three enemies within 1,500 Hammer units does not necessarily mean three simultaneous threats. Visibility, geometry and orientation matter.

---

# 6. Round impact and team contribution

Not every good highlight needs to be a clutch or a mechanical achievement.

There are plenty of interesting moments that involve helping the team win an important fight.

I'd implement the following identifiers.

### Opening kills

The first kill of the round.

Additional context:

- Was it a successful entry?
- Did the player die immediately afterward?
- Was the kill traded?
- Did the kill create a numerical advantage?
- Was it against an AWPer holding an important angle?
- Did it result in a site entry?

An uncontested opening kill followed by a successful site execution is worth highlighting.

### Trade kills

A player kills an opponent shortly after that opponent kills a teammate.

I'd track:

- Time between teammate death and trade.
- Whether the trade restored numerical parity.
- Distance between the two teammates.
- Weapon used.
- Whether the traded player had already dealt damage.

A particularly fast trade can make a good short clip.

### Team wipe

A player eliminates the last surviving opponent.

This deserves its own tag, but don't automatically equate it with an ace. A team wipe can involve multiple teammates.

### Round-winning kills

Identify the kill that actually ends the round.

Additional priority when:

- The round was previously close.
- The player was clutching.
- The kill happened during a retake.
- The kill prevented a defuse.
- The match score makes the round particularly important.

### Match-point situations

I'd surface:

- Match-point kills.
- Overtime round-winning kills.
- Last-round clutches.
- Kills that secure an important comeback.
- Kills that prevent the opponent from reaching match point.

A normal 3K in overtime can be more significant than a 3K in a routine early round.

One caveat: don't simply multiply every final-round highlight by a fixed bonus. Check the actual score before the round. A final round in a 12–5 match is very different from a deciding round at 12–12.

---

# 7. Utility and teamplay

This is an area that I think is underrepresented in basic highlight systems.

For your 5-stack, I'd particularly like to see interactions between players.

### Flashbangs

For every flashbang, identify:

- Who threw it.
- How many opponents were blinded.
- Total blindness duration.
- Which teammate capitalized on the flash.
- Time between flash detonation and kill.
- Whether the flashed opponent was killed before recovering.

Example:

```text
ROUND 15

Player A:
  Flashbang blinded 3 opponents.
  Total blindness: 4.2 seconds.

Player B:
  Killed two blinded opponents.
  Time from flash to first kill: 310 ms.

Suggested highlight:
  Coordinated flash-assisted double kill.
```

Flash assists are already recognized by common CS2 analysis systems. Awpy, for example, exposes flash assists, enemies flashed and total blindness duration as separate metrics. [awpy.readthedocs.io](https://awpy.readthedocs.io/en/latest/reference.html?utm_source=chatgpt.com)

### HE and Molotov damage

Track:

- Total damage.
- Number of opponents affected.
- Kills resulting from utility.
- Utility damage followed by a teammate's kill.
- Molotov forcing an opponent out of position.
- An opponent dying while escaping utility.

A 70-damage HE followed by a teammate getting a double kill is a potentially good coordinated moment.

### Smoke and wallbang kills

Already available as direct kill attributes, but I'd improve their scoring by considering:

- Distance.
- Weapon.
- Number of penetrated objects.
- Whether the kill was a headshot.
- Whether it was the first shot.
- Whether it occurred during a clutch.

A smoke wallbang headshot from an AWP is much more interesting than an ordinary wallbang.

### Teamplay sequences

Some examples worth detecting:

- Player A flashes, Player B gets two kills.
- Player A deals significant HE damage, Player B finishes the opponents.
- Player A dies, Player B instantly trades both enemies.
- Two players simultaneously engage different opponents and both win.
- One player distracts an enemy while another gets the kill.

I'd consider these `team_sequence` candidates.

They could be especially useful for your group because you don't necessarily want the application to only recommend clips featuring the player with the highest kill count.

---

# 8. Funny, unusual and chaotic moments

Since your friend also makes funny compilations, I would keep a completely separate category for these.

Some good automatic identifiers:

| Event                         | Why it could be interesting                    |
| ----------------------------- | ---------------------------------------------- |
| Team kill                     | Accidental or unfortunate teammate elimination |
| Self-kill                     | Suicide or environmental death                 |
| HE kill                       | Grenade kill                                   |
| Molotov kill                  | Fire-related elimination                       |
| Knife kill                    | Unusual close-range interaction                |
| Zeus kill                     | Unexpected short-range kill                    |
| Failed clutch                 | Player gets several kills but ultimately loses |
| Failed defuse                 | Defuse starts but doesn't complete             |
| Bomb explosion                | Players fail to escape in time                 |
| Fall damage death             | Environmental accident                         |
| Team flash                    | Teammate blinds another teammate               |
| Self-flash                    | Player blinds themselves                       |
| Extremely low damage kill     | Opponent dies after a tiny amount of damage    |
| Near-death survival           | Player survives with 1 HP                      |
| Spray disaster                | Large number of shots with very little damage  |
| Weapon switch kill            | Player switches weapons during an engagement   |
| Unexpected grenade trajectory | Grenade bounces or lands somewhere unintended  |

I'd also detect **comically bad engagements**.

For example:

- Player fires 20 bullets and hits nothing.
- Opponent misses an entire magazine.
- Two players shoot each other without dealing meaningful damage.
- Player starts reloading just as an opponent appears.
- Player gets killed by their own grenade or fire.
- Player pulls out a grenade and gets eliminated immediately.

These are not necessarily fragmovie material, but they're excellent compilation material.

One limitation: the parser can identify the underlying events, but it cannot reliably tell whether something was funny without understanding the visual context. These should be surfaced as suggestions, not automatically classified as comedic successes.

---

# 9. The scoring model I'd recommend

Now we have quite a lot of potential signals. The important thing is not to create an enormous additive formula where every small event contributes another arbitrary five points.

I'd use five independent scores.

| Dimension              | Weight | Examples                                                   |
| ---------------------- | -----: | ---------------------------------------------------------- |
| Mechanical execution   |    30% | Flick, one-tap, fast acquisition, spray transfer           |
| Sequence quality       |    25% | Rapid 2K/3K/4K, kill chain, consecutive engagements        |
| Situational difficulty |    20% | Clutch, low HP, weapon disadvantage, outnumbered           |
| Round impact           |    15% | WPA, opening advantage, round-winning kill                 |
| Spectacle              |    10% | Wallbang, smoke kill, no-scope, blind kill, unusual weapon |

These are suggested starting weights, not empirically calibrated values.

I'd keep the funny-event score separate rather than forcing it into the same scoring model.

### A. Example scoring

Consider three hypothetical moments.

| Feature               |   Moment A | Moment B |     Moment C |
| --------------------- | ---------: | -------: | -----------: |
| Kills                 |          1 |        3 |            2 |
| Headshots             |          1 |        2 |            2 |
| Flick                 |        42° |       8° |          30° |
| Time between kills    |        N/A |    1.8 s |        0.7 s |
| Initial situation     |        5v5 |      5v5 |          1v3 |
| Player health         |        100 |      100 |           18 |
| Weapon                |         AK |       AK |       Deagle |
| Round won             |        Yes |      Yes |          Yes |
| Special circumstances | Long-range |     None | Bomb planted |

My expected ranking:

1. Moment C: difficult clutch, low health, Deagle, quick double kill.
2. Moment A: impressive standalone flick headshot.
3. Moment B: respectable triple kill, but relatively ordinary execution.

A basic multikill system would probably rank B first.

A movie-oriented system should recognize why C and A deserve attention.

### B. Don't count the same achievement multiple times

This is important.

Imagine a player gets three headshot kills within one second.

A naive scoring system might reward:

- Three individual kills.
- Three headshots.
- One 3K.
- Three first-shot kills.
- Two rapid kill intervals.

That creates a highly inflated score.

Some of these are independent achievements, but others describe the same underlying action.

I'd use capped bonuses and diminishing returns.

For example:

- Base sequence score for the 3K.
- Additional bonus for how quickly it happened.
- Additional bonus for headshots.
- Additional bonus for difficult target acquisition.
- Additional bonus for round context.

Don't add a completely independent large bonus for every kill when the sequence has already received a multikill score.

### C. Normalize mechanical metrics

This is where I'd avoid hardcoding universal thresholds.

A 30-degree flick with an AK is not necessarily equivalent to a 30-degree flick with an AWP. Likewise, a 250 ms time-to-damage at 10 metres shouldn't be judged identically to one at 50 metres.

I'd maintain reference distributions for:

- Each weapon.
- Each player.
- Distance brackets.
- First-shot versus spray engagements.
- Stationary versus moving shots.

Then calculate percentiles.

For example:

```text
Player A — AK flicks

Median:          8°
90th percentile: 19°
95th percentile: 26°
99th percentile: 37°

Current kill:    42°
Classification:  Exceptional
```

These are illustrative values.

This allows you to detect moments that are unusual for that particular player, without treating every player in the stack as having identical mechanics.

SCOPE.GG also uses player comparison groups and percentile distributions to provide context for individual metrics. Its methodology makes the important distinction that a high percentile is an unusual observation, not automatically proof of skill or ability. [SCOPE.GG](https://scope.gg/methodology/?utm_source=chatgpt.com)

I would combine personal percentiles with absolute thresholds. Otherwise, a relatively average player might get an extremely high score simply because an action was unusual for them.

---

# 10. A particularly important distinction: reaction time versus target acquisition

I'd be careful with this one because it is tempting to overvalue.

You mentioned wanting to detect:

> An enemy appears, and the player hits them almost immediately.

That's absolutely worth detecting.

However, there are several different measurements:

| Metric                     | Measurement                                 |
| -------------------------- | ------------------------------------------- |
| Target appearance          | First moment the enemy becomes visible      |
| Initial crosshair distance | Angular distance from the enemy             |
| First aim movement         | First significant movement toward the enemy |
| Target acquisition         | Crosshair reaches the target                |
| First shot                 | First weapon-fire event                     |
| First damage               | First successful damage event               |
| Kill                       | Player death event                          |

I'd preserve all seven.

For example:

```text
TARGET ACQUISITION

Enemy first visible:    12:34:100
Aim movement begins:    12:34:140
Crosshair acquired:     12:34:240
First shot:             12:34:255
First damage:           12:34:271
Kill:                   12:34:305
```

This is much more informative than simply reporting 205 ms reaction time.

It tells you whether the player:

- Reacted quickly.
- Had to make a significant adjustment.
- Acquired the target quickly.
- Actually landed the first shot.
- Finished the opponent efficiently.

**A technical caveat:** visibility reconstruction isn't perfect. Static map geometry doesn't account for every smoke, door or dynamic obstruction. A target being geometrically visible also doesn't mean the player actually noticed it. Demo timing and lag compensation introduce additional uncertainty.

I'd therefore give reaction-related signals a confidence rating.

For example:

- High: reliable visibility transition, valid player commands and clear shot sequence.
- Medium: reconstructed visibility, but some uncertainty in the timing.
- Low: visibility inferred from radar spotting or incomplete player-state data.

Don't let a potentially unreliable 150 ms reaction measurement outrank an otherwise spectacular play solely because of that number.

# 11. One additional opportunity: inspect CS2's `bullet_damage` event

While researching the available signals, I found something particularly interesting in Valve's current `mod.gameevents` definitions.

Besides the usual `player_death`, `player_hurt` and `weapon_fire` events, CS2 defines a `bullet_damage` event with considerably more detailed information:

- Actual shooting angle (`shoot_ang_x/y/z`).
- Aim punch.
- Attack tick and fractional tick.
- Render tick and fractional tick.
- Total inaccuracy.
- Movement inaccuracy.
- Airborne inaccuracy.
- Recoil index.
- Number of penetrated surfaces.
- Whether the shot was unscoped.
- Whether the player was airborne.

Source: [Valve's GameTracking-CS2 mod.gameevents](https://github.com/SteamTracking/GameTracking-CS2/blob/master/game/csgo/pak01_dir/resource/mod.gameevents). [GitHub](https://github.com/SteamTracking/GameTracking-CS2/blob/master/game/csgo/pak01_dir/resource/mod.gameevents?utm_source=chatgpt.com)

This could be particularly valuable for distinguishing legitimate mechanical precision from shots that connected despite substantial inaccuracy.

I'd ask your agent to check whether `bullet_damage` is actually emitted in your matchmaking demos and whether the current parser exposes it correctly. Its presence in Valve's event definitions doesn't guarantee consistent availability in every recording.

If available, I'd prioritize testing it.

It could give you a much better foundation for:

- Accurate bullet-to-damage correlation.
- Shot timing and lag-compensation analysis.
- First-bullet hit identification.
- Spray analysis.
- Unusual shot-quality detection.
- Distinguishing actual aim movement from recoil compensation.

---

# 12. How I'd organize the final recommendation engine

I'd avoid building one detector for each possible highlight type. Instead, use a hierarchy.

```text
DEMO
 |
 +-- MATCH CONTEXT
 |     |
 |     +-- Players
 |     +-- Teams
 |     +-- Economy
 |     +-- Round state
 |     +-- Score
 |
 +-- EVENT DETECTION
 |     |
 |     +-- Kills
 |     +-- Damage
 |     +-- Shots
 |     +-- Grenades
 |     +-- Bomb events
 |     +-- Player deaths
 |
 +-- FEATURE EXTRACTION
 |     |
 |     +-- Mechanical execution
 |     +-- Engagement difficulty
 |     +-- Movement
 |     +-- Utility effectiveness
 |     +-- Clutch state
 |     +-- Round impact
 |
 +-- MOMENT DETECTION
 |     |
 |     +-- Individual kills
 |     +-- Multikill sequences
 |     +-- Spray transfers
 |     +-- Clutches
 |     +-- Team sequences
 |     +-- Funny events
 |
 +-- RANKING
 |     |
 |     +-- Mechanical score
 |     +-- Sequence score
 |     +-- Difficulty score
 |     +-- Impact score
 |     +-- Spectacle score
 |     +-- Confidence
 |
 +-- REVIEW QUEUE
       |
       +-- Ranked candidates
       +-- Explanations
       +-- Demo timestamps
       +-- Clip boundaries
       +-- Manual approval
```

An important implementation detail: **individual kills should be the primitive records, but moments should be the primary ranking entities.**

For example, if somebody kills three opponents in 1.2 seconds, you don't want three unrelated recommendations competing against each other.

You want one recommendation containing three kills, with each kill individually inspectable.

Likewise, an individual 50-degree flick headshot should be able to appear independently.

This gives you both types of discovery.

## What I'd want displayed in the application

Something like this:

### Match: Mirage — 16:13

**Top highlights**

| Rank | Player   | Moment             | Score | Classification |
| ---: | -------- | ------------------ | ----: | -------------- |
|    1 | Player A | 1v3 Deagle retake  |    96 | Exceptional    |
|    2 | Player C | 3K spray transfer  |    91 | Excellent      |
|    3 | Player B | 42° flick headshot |    88 | Excellent      |
|    4 | Player D | AWP smoke wallbang |    83 | Excellent      |
|    5 | Player A | 18 HP 2K           |    79 | Very good      |
|    6 | Player E | Flash-assisted 3K  |    76 | Very good      |
|    7 | Player C | Eco 4K             |    74 | Very good      |

Clicking a moment should expand the evidence:

```text
PLAYER A — 1V3 DEAGLE RETAKE

Round: 18
Timestamp: 26:41
Start tick: 102400
End tick: 103220

CONTEXT
  Initial situation: 1v3
  Bomb: Planted
  Health: 18 HP
  Weapon: Desert Eagle
  Opponent equipment: Full buy

EXECUTION
  Kills: 3
  Headshots: 2
  First-shot kills: 2
  Fastest consecutive kills: 480 ms

ROUND IMPACT
  Round won
  Estimated WPA: +XX percentage points

TAGS
  [1v3] [LOW HP] [DEAGLE] [RETAKE]
  [MULTIKILL] [HEADSHOTS]

Confidence: High

[Open demo] [Add to recording queue]
```

The numbers here are illustrative.

I'd also allow filtering by combinations:

- Show all 1vX clutches.
- Show all kills with flicks above 30 degrees.
- Show all first-shot headshots.
- Show all 2Ks completed within one second.
- Show all kills with less than 25 HP.
- Show all eco kills against full buys.
- Show all wallbangs and smoke kills.
- Show all spray transfers.

This is where the utility becomes much more valuable than a conventional highlights browser.

---

# 13. Implementation priority: what I'd actually build

There is a lot of potential here, but I wouldn't implement everything simultaneously.

Considering your workload of approximately 1,000–1,250 kills over ten matches, I'd prioritize features by how much useful information they add relative to their implementation complexity.

| Priority | Feature                                     | Implementation difficulty | Expected value |
| -------- | ------------------------------------------- | ------------------------- | -------------- |
| 1        | Time between consecutive kills              | Low                       | Very high      |
| 2        | Rapid multikill sequences                   | Low                       | Very high      |
| 3        | Clutch detection and difficulty             | Medium                    | Very high      |
| 4        | Low-HP kills and engagements                | Low                       | High           |
| 5        | First-shot kills/headshots                  | Low–medium                | Very high      |
| 6        | Weapon and distance modifiers               | Low                       | High           |
| 7        | Opening kills and trades                    | Low                       | High           |
| 8        | Bomb and round context                      | Medium                    | Very high      |
| 9        | Flick magnitude and aim adjustment          | Medium                    | Very high      |
| 10       | Spray transfer detection                    | Medium                    | Very high      |
| 11       | Flash-assisted sequences                    | Medium                    | High           |
| 12       | WPA calculation                             | Medium–high               | High           |
| 13       | Movement difficulty                         | Medium                    | High           |
| 14       | Visibility-based reaction estimates         | High                      | High           |
| 15       | Crosshair acquisition and target difficulty | High                      | Very high      |
| 16       | Advanced utility/team coordination          | High                      | Medium–high    |
| 17       | Funny-event detection                       | Low–medium                | Medium–high    |

I'd start with priorities 1–8. They should already produce a substantial improvement over basic sorting.

Then I'd add mechanical analysis, particularly flicks and spray transfers.

Finally, I'd investigate visibility reconstruction, WPA and the more sophisticated engagement-difficulty calculations.

### One more thing: feedback should become part of the system

Give your friend three actions for every candidate:

- Keep.
- Skip.
- Favorite.

Also allow a reason for skipping, such as:

- Boring.
- Not visually impressive.
- Already included in another clip.
- Incorrect detection.
- Interesting but not suitable for this montage.

After 10–20 matches, you could start evaluating which features actually predict what your friend wants to use.

You don't need ML initially. Even simple adjustments to weights based on this feedback could substantially improve ranking.

---

# 14. Research references worth keeping

These are the most useful resources I encountered while investigating the metrics:

**[SCOPE.GG — CS2 Methodology](https://scope.gg/methodology/)**

Updated November 6, 2026. A particularly useful reference for understanding how demo events become metrics, including first-bullet accuracy, TTK, trades, clutch situations, utility and player comparisons. [SCOPE.GG](https://scope.gg/methodology/?utm_source=chatgpt.com)

**[Awpy — Round Win Probability and Player WPA](https://awpy.readthedocs.io/en/latest/win-prob.html)**

Probably the most interesting reference for your clutch and round-impact analysis. Its model provides a good starting point for evaluating situational advantage and the impact of individual actions. [awpy.readthedocs.io](https://awpy.readthedocs.io/en/latest/win-prob.html?utm_source=chatgpt.com)

**[HLTV — Using Clutch Stats Effectively](https://www.hltv.org/news/35531/using-clutch-stats-effectively)**

Useful discussion of why opponent count, difficulty and sample size matter when evaluating clutches. [HLTV.org](https://www.hltv.org/news/35531/using-clutch-stats-effectively?utm_source=chatgpt.com)

**[Valve — CS2 Game Events](https://github.com/SteamTracking/GameTracking-CS2/blob/master/game/csgo/pak01_dir/resource/mod.gameevents)**

The event definitions are worth exploring, particularly `bullet_damage`, `player_hurt` and `player_death`. [GitHub](https://github.com/SteamTracking/GameTracking-CS2/blob/master/game/csgo/pak01_dir/resource/mod.gameevents?utm_source=chatgpt.com)

---

## My final recommendation

I'd concentrate on three capabilities above everything else:

**1. Mechanical highlight detection.** Identify the genuinely impressive individual kills: difficult flicks, first-shot headshots, spray transfers, fast target acquisition and unusual movement shots.

**2. Situational highlight detection.** Identify moments that are impressive because of the circumstances: 1vX, low HP, weapon disadvantages, retakes, bomb pressure and significant round swings.

**3. Sequence reconstruction.** Identify when multiple individually ordinary kills combine into an exceptional moment, especially rapid multikills and coordinated engagements.

Together, these should give you a much better highlight discovery system without needing any AI vision model or complicated ML pipeline.

One particularly valuable design decision would be to preserve the individual feature values and their confidence alongside every recommendation. That makes the ranking explainable and allows you to improve its heuristics without reprocessing the original demos.

The eventual objective should be that your friend opens ten matches and sees perhaps 40 genuinely promising moments, each with a reason why it was selected, rather than having to manually inspect 1,200 kills.
