/** Battle lobby (challenges over LAN), live battles, and the replay viewer. */

import { api } from './api';
import { el, toast, toastError, ws } from './state';
import { getIdentity } from './wallet';
import { BattleStage } from './renderer';
import { requireIdentityCard } from './mintView';
import type {
  BattleConfig,
  Challenge,
  ServerWsMessage,
  Side,
  TurnRecord,
} from '../../shared/types';
import { STRUGGLE_MOVE_ID, TYPE_NAMES } from '../../shared/constants';
import { createBattle, stepTurn, stateHash, STRUGGLE } from '../../shared/engine';
import { maxHp } from '../../shared/formulas';

function moveNamesOf(config: BattleConfig): Record<string, string> {
  const names: Record<string, string> = { [STRUGGLE_MOVE_ID]: STRUGGLE.name };
  for (const [id, m] of Object.entries(config.moves_by_id)) names[id] = m.name;
  return names;
}

// ---------------------------------------------------------------------------
// Battle / Challenge screen
// ---------------------------------------------------------------------------

export async function renderBattle(container: HTMLElement): Promise<void> {
  container.append(el('h1', {}, 'Battle'));
  if (!requireIdentityCard(container)) return;
  const identity = getIdentity()!;
  const myCreatures = await api.creatures(identity.player_id);

  if (myCreatures.length === 0) {
    container.append(el('div', { class: 'card' }, 'Mint a creature first, then come back to battle.'));
    return;
  }

  const lobby = el('div', {});
  const arena = el('div', {});
  container.append(lobby, arena);

  // ---- lobby -------------------------------------------------------------
  const creatureSel = el('select', {});
  for (const c of myCreatures) {
    creatureSel.append(el('option', { value: c.creature_id }, `${c.nickname} (Lv ${c.level} ${TYPE_NAMES[c.type_id]})`));
  }

  const createBtn = el('button', {}, 'Create challenge');
  const codeInput = el('input', { placeholder: 'CHL-XXXX-XXXX-XXXX', style: 'text-transform:uppercase' });
  const joinBtn = el('button', { class: 'secondary' }, 'Join by code');
  const myCode = el('div', { class: 'mono' });
  const onlineBox = el('div', { class: 'row' });
  const challengeBox = el('div', {});

  lobby.append(
    el('div', { class: 'card' },
      el('h2', {}, 'Your fighter'),
      creatureSel,
      el('div', { class: 'row', style: 'margin-top:10px' }, createBtn, codeInput, joinBtn),
      myCode,
    ),
    el('div', { class: 'card' }, el('h2', {}, 'Players online'), onlineBox),
    el('div', { class: 'card' }, el('h2', {}, 'Open challenges'), challengeBox),
  );

  createBtn.addEventListener('click', () => {
    ws.send({ type: 'CREATE_CHALLENGE', creature_id: creatureSel.value });
  });
  joinBtn.addEventListener('click', () => {
    const code = codeInput.value.trim().toUpperCase();
    if (!code) return toast('enter a challenge code', true);
    ws.send({ type: 'JOIN_CHALLENGE', challenge_id: code, creature_id: creatureSel.value });
  });

  const renderChallenges = (challenges: Challenge[]) => {
    challengeBox.innerHTML = '';
    if (challenges.length === 0) {
      challengeBox.append(el('p', { class: 'hint' }, 'No open challenges. Create one and share the code!'));
      return;
    }
    for (const ch of challenges) {
      const row = el('div', { class: 'row', style: 'margin-bottom:6px' });
      row.append(el('span', { class: 'mono' }, ch.challenge_id));
      if (ch.host_player_id === identity.player_id) {
        const cancel = el('button', { class: 'small danger' }, 'Cancel');
        cancel.addEventListener('click', () => ws.send({ type: 'CANCEL_CHALLENGE', challenge_id: ch.challenge_id }));
        row.append(el('span', { class: 'tag' }, 'yours'), cancel);
      } else {
        const join = el('button', { class: 'small' }, 'Join');
        join.addEventListener('click', () =>
          ws.send({ type: 'JOIN_CHALLENGE', challenge_id: ch.challenge_id, creature_id: creatureSel.value }),
        );
        row.append(join);
      }
      challengeBox.append(row);
    }
  };

  // ---- live battle ---------------------------------------------------------
  let stage: BattleStage | null = null;
  let session: {
    challengeId: string;
    config: BattleConfig;
    you: Side;
    usesLeft: number[];
    buttons: HTMLButtonElement[];
    statusLine: HTMLElement;
    logBox: HTMLElement;
  } | null = null;

  const startBattle = (msg: Extract<ServerWsMessage, { type: 'BATTLE_START' }>) => {
    lobby.style.display = 'none';
    arena.innerHTML = '';
    stage?.destroy();
    stage = new BattleStage(msg.config, msg.max_hp_a, msg.max_hp_b);

    const you = msg.you;
    const mine = you === 'A' ? msg.config.creature_a : msg.config.creature_b;
    const opponent = you === 'A' ? msg.config.creature_b : msg.config.creature_a;
    const logBox = el('div', { class: 'log' });
    stage.onLog = (html) => {
      const line = el('div', {});
      line.innerHTML = html;
      logBox.append(line);
      logBox.scrollTop = logBox.scrollHeight;
    };

    const statusLine = el('p', { class: 'hint', style: 'text-align:center' }, 'Choose a move!');
    const moveBtns = el('div', { class: 'movebtns' });
    const buttons: HTMLButtonElement[] = [];
    const usesLeft = mine.move_ids.map((id) => msg.config.moves_by_id[id]?.uses ?? 0);

    mine.move_ids.forEach((moveId, index) => {
      const move = msg.config.moves_by_id[moveId];
      if (!move) return;
      const btn = el('button', {},
        move.name,
        el('span', { class: 'sub' }, `${TYPE_NAMES[move.type_id]} · pow ${move.power} · acc ${move.accuracy} · uses ${usesLeft[index]}`),
      );
      btn.addEventListener('click', () => {
        for (const b of buttons) b.disabled = true;
        statusLine.textContent = 'Waiting for opponent…';
        ws.send({ type: 'CHOOSE_MOVE', challenge_id: msg.challenge_id, move_index: index });
      });
      buttons.push(btn);
      moveBtns.append(btn);
    });

    arena.append(
      el('h2', { style: 'text-align:center' }, `${mine.nickname} vs ${opponent.nickname}`),
      stage.canvas,
      statusLine,
      moveBtns,
      logBox,
    );
    session = { challengeId: msg.challenge_id, config: msg.config, you, usesLeft, buttons, statusLine, logBox };
  };

  const onTurn = async (msg: Extract<ServerWsMessage, { type: 'TURN_RESOLVED' }>) => {
    if (!session || !stage) return;
    // update local uses display
    const myMoveId = session.you === 'A' ? msg.turn.player_a_move_id : msg.turn.player_b_move_id;
    const mine = session.you === 'A' ? session.config.creature_a : session.config.creature_b;
    const idx = mine.move_ids.indexOf(myMoveId);
    if (idx >= 0) {
      session.usesLeft[idx] -= 1;
      const move = session.config.moves_by_id[myMoveId];
      if (move) {
        session.buttons[idx].querySelector('.sub')!.textContent =
          `${TYPE_NAMES[move.type_id]} · pow ${move.power} · acc ${move.accuracy} · uses ${session.usesLeft[idx]}`;
      }
    }
    stage.playTurn(msg.turn, moveNamesOf(session.config));
    await stage.whenIdle();
    if (session) {
      session.statusLine.textContent = 'Choose a move!';
      for (const b of session.buttons) b.disabled = false;
    }
  };

  const onEnd = async (msg: Extract<ServerWsMessage, { type: 'BATTLE_END' }>) => {
    if (!session || !stage) return;
    for (const b of session.buttons) b.disabled = true;
    await stage.whenIdle();
    session.statusLine.innerHTML = '';
    const verified = msg.result.verified
      ? el('span', { class: 'tag good' }, `✓ verified by ${msg.result.validator_ids.length} validators`)
      : el('span', { class: 'tag bad' }, '✗ validators disagreed');
    const replayBtn = el('button', { class: 'secondary small' }, 'Watch replay');
    replayBtn.addEventListener('click', () => (location.hash = `#/replay/${msg.result.battle_id}`));
    const backBtn = el('button', { class: 'small' }, 'Back to lobby');
    backBtn.addEventListener('click', () => {
      container.innerHTML = '';
      renderBattle(container);
    });
    session.statusLine.append(
      el('div', { class: 'row', style: 'justify-content:center' },
        verified,
        el('span', { class: 'mono' }, `replay ${msg.result.replay_hash.slice(0, 12)}…`),
        replayBtn,
        backBtn,
      ),
    );
    session = null;
  };

  // ---- websocket wiring ----------------------------------------------------
  const unsubscribe = ws.on((msg) => {
    switch (msg.type) {
      case 'WELCOME':
      case 'ONLINE_PLAYERS':
        onlineBox.innerHTML = '';
        for (const p of msg.online) {
          onlineBox.append(el('span', { class: 'tag' + (p.player_id === identity.player_id ? ' good' : '') }, p.display_name));
        }
        break;
      case 'CHALLENGE_LIST':
        renderChallenges(msg.challenges);
        break;
      case 'CHALLENGE_CREATED':
        myCode.textContent = '';
        myCode.append(
          el('p', {}, 'Share this code with your opponent: '),
          el('b', { class: 'mono', style: 'font-size:16px; color:var(--accent)' }, msg.challenge.challenge_id),
        );
        break;
      case 'BATTLE_START':
        startBattle(msg);
        break;
      case 'TURN_RESOLVED':
        void onTurn(msg);
        break;
      case 'BATTLE_END':
        void onEnd(msg);
        break;
      case 'ERROR':
        toast(msg.message, true);
        if (session) for (const b of session.buttons) b.disabled = false;
        break;
    }
  });
  ws.connect();

  // clean up when the router swaps views
  const observer = new MutationObserver(() => {
    if (!document.body.contains(container)) {
      unsubscribe();
      stage?.destroy();
      observer.disconnect();
    }
  });
  observer.observe(document.getElementById('app')!, { childList: true });
}

// ---------------------------------------------------------------------------
// Replay viewer: re-simulates the battle locally with the shared engine
// ---------------------------------------------------------------------------

export async function renderReplay(container: HTMLElement, battleId: string): Promise<void> {
  container.append(el('h1', {}, 'Replay'));
  let battle;
  try {
    battle = await api.battle(battleId);
  } catch (err) {
    container.append(el('div', { class: 'card' }, 'Battle not found.'));
    return toastError(err);
  }

  const config = battle.config;
  const a = config.creature_a;
  const b = config.creature_b;
  const stage = new BattleStage(config, maxHp(a.hp_base, a.level), maxHp(b.hp_base, b.level));
  const logBox = el('div', { class: 'log' });
  stage.onLog = (html) => {
    const line = el('div', {});
    line.innerHTML = html;
    logBox.append(line);
    logBox.scrollTop = logBox.scrollHeight;
  };

  // Local deterministic re-simulation (this IS the verification concept):
  const local = createBattle(config);
  for (const t of battle.turns) {
    if (local.ended) break;
    stepTurn(local, t.player_a_move_index, t.player_b_move_index);
  }
  const localHash = stateHash(local);
  const localMatch = localHash === battle.final_state_hash;

  let cursor = 0;
  let playing = false;
  const names = moveNamesOf(config);

  const playNext = async (): Promise<boolean> => {
    if (cursor >= battle.turns.length) return false;
    const turn: TurnRecord = battle.turns[cursor++];
    stage.playTurn(turn, names);
    await stage.whenIdle();
    return cursor < battle.turns.length;
  };

  const playBtn = el('button', {}, '▶ Play');
  const stepBtn = el('button', { class: 'secondary' }, 'Step');
  const restartBtn = el('button', { class: 'secondary' }, '↺ Restart');
  playBtn.addEventListener('click', async () => {
    if (playing) { playing = false; playBtn.textContent = '▶ Play'; return; }
    playing = true;
    playBtn.textContent = '⏸ Pause';
    while (playing) {
      const more = await playNext();
      if (!more) { playing = false; playBtn.textContent = '▶ Play'; break; }
    }
  });
  stepBtn.addEventListener('click', () => { if (!playing) void playNext(); });
  restartBtn.addEventListener('click', () => {
    container.innerHTML = '';
    renderReplay(container, battleId);
  });

  container.append(
    el('div', { class: 'card' },
      el('div', { class: 'row' },
        el('b', {}, `${a.nickname} (Lv ${a.level})`), el('span', { class: 'hint' }, 'vs'), el('b', {}, `${b.nickname} (Lv ${b.level})`),
        el('span', { class: 'tag' }, `${battle.turns.length} turns`),
        battle.verified
          ? el('span', { class: 'tag good' }, `✓ ${battle.validator_ids.length} validators agree`)
          : el('span', { class: 'tag bad' }, '✗ not verified'),
        localMatch
          ? el('span', { class: 'tag good' }, '✓ re-simulated locally in your browser - hashes match')
          : el('span', { class: 'tag bad' }, `✗ local re-simulation mismatch (${localHash})`),
      ),
      el('div', { class: 'mono', style: 'margin-top:6px' },
        `battle ${battle.battle_id} · seed ${battle.battle_seed} · replay hash ${battle.replay_hash.slice(0, 16)}… · final state ${battle.final_state_hash}`),
    ),
    stage.canvas,
    el('div', { class: 'row', style: 'justify-content:center; margin-top:10px' }, playBtn, stepBtn, restartBtn),
    logBox,
  );

  const observer = new MutationObserver(() => {
    if (!document.body.contains(container)) {
      playing = false;
      stage.destroy();
      observer.disconnect();
    }
  });
  observer.observe(document.getElementById('app')!, { childList: true });
}
