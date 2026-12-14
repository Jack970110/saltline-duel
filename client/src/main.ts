import {
  QUICK_CHAT_PRESETS,
  type GameMode,
  type RoomSnapshot,
} from '@shared/protocol';
import { WEAPONS } from '@shared/weapons';
import { SoundEngine } from './audio/soundEngine';
import { SaltlineGameEngine, type HudTelemetry } from './game/engine';
import { NetClient, type ConnectionStatus } from './net/netClient';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const sound = new SoundEngine();

// DOM references
const canvas = $<HTMLCanvasElement>('game-canvas');
const toastEl = $('toast');
const reconnectBanner = $('reconnect-banner');

const screenEntry = $('screen-entry');
const screenLobby = $('screen-lobby');
const screenHud = $('screen-hud');
const screenEnd = $('screen-end');

const inputNickname = $<HTMLInputElement>('input-nickname');
const inputRoomCode = $<HTMLInputElement>('input-room-code');
const btnCreateRoom = $<HTMLButtonElement>('btn-create-room');
const btnJoinRoom = $<HTMLButtonElement>('btn-join-room');
const entryModePills = $('entry-mode-pills');

const lobbyRoomCode = $('lobby-room-code');
const lobbyRoster = $('lobby-roster');
const lobbyStatusText = $('lobby-status-text');
const lobbyModePills = $('lobby-mode-pills');
const lobbyLanHint = $('lobby-lan-hint');
const lobbyBotCmd = $('lobby-bot-cmd');
const btnCopyBot = $<HTMLButtonElement>('btn-copy-bot');
const btnCopyLocal = $<HTMLButtonElement>('btn-copy-local');
const btnCopyLan = $<HTMLButtonElement>('btn-copy-lan');
const btnLeaveLobby = $<HTMLButtonElement>('btn-leave-lobby');
const selectBotDiff = $<HTMLSelectElement>('select-bot-diff');
const btnSpawnBot = $<HTMLButtonElement>('btn-spawn-bot');
const btnToggleReady = $<HTMLButtonElement>('btn-toggle-ready');

const hudRoomTag = $('hud-room-tag');
const hudPingTag = $('hud-ping-tag');
const hudModeBadge = $('hud-mode-badge');
const hudScores = $('hud-scores');
const hudTimer = $('hud-timer');
const hudBeaconChip = $('hud-beacon-chip');
const hudKillfeed = $('hud-killfeed');
const hudChatfeed = $('hud-chatfeed');
const hudOnboarding = $('hud-onboarding');
const hudGuideDrawer = $('hud-guide-drawer');
const hudContextPrompt = $('hud-context-prompt');
const obStepMove = $('ob-step-move');
const obStepAds = $('ob-step-ads');
const obStepFire = $('ob-step-fire');
const obStepSwitch = $('ob-step-switch');
const obStepTactic = $('ob-step-tactic');
const hudCenterBanner = $('hud-center-banner');
const hudBannerTitle = $('hud-banner-title');
const hudBannerSub = $('hud-banner-sub');
const crosshairEl = $('crosshair');
const hitmarkerEl = $('hitmarker');
const damagePopupEl = $('damage-popup');
const damageVignetteEl = $('damage-vignette');
const damageArcWrap = $('damage-arc-wrap');
const hudHpBar = $('hud-hp-bar');
const hudHpVal = $('hud-hp-val');
const hudShieldBar = $('hud-shield-bar');
const hudShieldVal = $('hud-shield-val');
const hudWeaponName = $('hud-weapon-name');
const hudAmmoCur = $('hud-ammo-cur');
const hudAmmoMax = $('hud-ammo-max');
const hudReloadWrap = $('hud-reload-wrap');
const hudReloadBar = $('hud-reload-bar');
const slotRifle = $('slot-rifle');
const slotShotgun = $('slot-shotgun');

const pauseOverlay = $('pause-overlay');
const pauseTitle = $('pause-title');
const pauseDesc = $('pause-desc');
const btnResumeLock = $<HTMLButtonElement>('btn-resume-lock');
const rangeSens = $<HTMLInputElement>('range-sens');
const rangeVol = $<HTMLInputElement>('range-vol');
const btnAdsMode = $<HTMLButtonElement>('btn-ads-mode');
const btnBloomToggle = $<HTMLButtonElement>('btn-bloom-toggle');
const btnMute = $<HTMLButtonElement>('btn-mute');
const btnLeaveMatch = $<HTMLButtonElement>('btn-leave-match');

const endBadge = $('end-badge');
const endHeadline = $('end-headline');
const endSubline = $('end-subline');
const endStatsBody = $('end-stats-body');
const rematchStatus = $('rematch-status');
const btnVoteRematch = $<HTMLButtonElement>('btn-vote-rematch');
const btnReturnLobby = $<HTMLButtonElement>('btn-return-lobby');

let selectedCreateMode: GameMode = 'duel';
let currentRoom: RoomSnapshot | null = null;
let lanBaseUrl: string | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let hitmarkerTimer: ReturnType<typeof setTimeout> | null = null;
let damageArcTimer: ReturnType<typeof setTimeout> | null = null;

// Interactive onboarding checklist & H-key reference drawer state
const ONBOARDING_STORAGE_KEY = 'saltline_onboarding_done_v1';
let onboardingCompleted = localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
let guideDrawerOpen = false;
const obFlags = {
  moved: false,
  sprinted: false,
  ads: false,
  fired: false,
  switched: false,
  tactic: false,
};

function refreshGuidePanels(): void {
  const inMatch =
    currentRoom !== null &&
    (currentRoom.phase === 'countdown' ||
      currentRoom.phase === 'round_active' ||
      currentRoom.phase === 'round_end');
  if (!inMatch) {
    hudOnboarding.classList.add('hidden');
    hudGuideDrawer.classList.add('hidden');
    return;
  }
  hudGuideDrawer.classList.toggle('hidden', !guideDrawerOpen);
  hudOnboarding.classList.toggle('hidden', guideDrawerOpen || onboardingCompleted);
}

function markOnboardingStep(el: HTMLElement, done: boolean): void {
  el.classList.toggle('done', done);
  const check = el.querySelector('.ob-check');
  if (check) check.textContent = done ? '✓' : '○';
}

function handlePlayerAction(
  action: 'move' | 'sprint' | 'ads' | 'fire' | 'switch' | 'crouch' | 'reload'
): void {
  if (onboardingCompleted) return;
  let changed = false;
  if (action === 'move' && !obFlags.moved) {
    obFlags.moved = true;
    changed = true;
  } else if (action === 'sprint' && !obFlags.sprinted) {
    obFlags.sprinted = true;
    changed = true;
  } else if (action === 'ads' && !obFlags.ads) {
    obFlags.ads = true;
    changed = true;
  } else if (action === 'fire' && !obFlags.fired) {
    obFlags.fired = true;
    changed = true;
  } else if (action === 'switch' && !obFlags.switched) {
    obFlags.switched = true;
    changed = true;
  } else if ((action === 'crouch' || action === 'reload') && !obFlags.tactic) {
    obFlags.tactic = true;
    changed = true;
  }
  if (!changed) return;

  const moveDone = obFlags.moved && obFlags.sprinted;
  markOnboardingStep(obStepMove, moveDone);
  markOnboardingStep(obStepAds, obFlags.ads);
  markOnboardingStep(obStepFire, obFlags.fired);
  markOnboardingStep(obStepSwitch, obFlags.switched);
  markOnboardingStep(obStepTactic, obFlags.tactic);

  if (
    moveDone &&
    obFlags.ads &&
    obFlags.fired &&
    obFlags.switched &&
    obFlags.tactic
  ) {
    onboardingCompleted = true;
    localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    showToast('新手热身完成！对局中随时按 [H] 可再次打开完整键位指引');
    setTimeout(() => refreshGuidePanels(), 1600);
  }
}

function showToast(text: string): void {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pushKillFeed(text: string, headshot: boolean): void {
  const item = document.createElement('div');
  item.className = 'kill-item';
  item.innerHTML = `${escapeHtml(text)}${
    headshot ? '<span class="hs-tag">[爆头]</span>' : ''
  }`;
  hudKillfeed.prepend(item);
  while (hudKillfeed.children.length > 5) {
    hudKillfeed.lastElementChild?.remove();
  }
  setTimeout(() => item.remove(), 5500);
}

function pushChatFeed(nickname: string, color: string, text: string): void {
  const item = document.createElement('div');
  item.className = 'chat-item';
  item.style.borderLeftColor = color;
  item.innerHTML = `<strong style="color:${color}">${escapeHtml(
    nickname
  )}</strong>：${escapeHtml(text)}`;
  hudChatfeed.appendChild(item);
  while (hudChatfeed.children.length > 4) {
    hudChatfeed.firstElementChild?.remove();
  }
  setTimeout(() => item.remove(), 5000);
}

// Fetch LAN network info so local host can copy 1-click LAN invite links.
// On public deployments (domain/公网), the server-side LAN IP is useless —
// the same-origin link is already the share link, so we hide the LAN button.
function isPrivateHost(host: string): boolean {
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host)) return true;
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return true;
  return false;
}

async function loadNetworkInfo(): Promise<void> {
  try {
    if (!isPrivateHost(window.location.hostname)) {
      btnCopyLan.classList.add('hidden');
      renderRoomUI();
      return;
    }
    const resp = await fetch('./api/network-info');
    if (!resp.ok) return;
    const data = (await resp.json()) as {
      lanAddresses: string[];
      clientPort: number;
    };
    if (data.lanAddresses && data.lanAddresses.length > 0) {
      const port = window.location.port || String(data.clientPort);
      lanBaseUrl = `${window.location.protocol}//${data.lanAddresses[0]}:${port}`;
      btnCopyLan.classList.remove('hidden');
      renderRoomUI();
    }
  } catch {
    // ignore
  }
}

const net = new NetClient({
  onStatusChange(status: ConnectionStatus) {
    if (status === 'reconnecting') {
      reconnectBanner.classList.remove('hidden');
    } else {
      reconnectBanner.classList.add('hidden');
    }
  },
  onWelcome(msg) {
    engine.setIdentity(msg.playerId);
    currentRoom = msg.room;
    engine.applyRoomState(msg.room);
    renderRoomUI();
    showToast(`已进入房间 ${msg.roomCode}`);
    // Sync room query param in URL without reload
    const url = new URL(window.location.href);
    url.searchParams.set('room', msg.roomCode);
    window.history.replaceState({}, '', url.toString());
  },
  onRoomState(room) {
    currentRoom = room;
    engine.applyRoomState(room);
    renderRoomUI();
  },
  onPlayerPose(msg) {
    engine.handlePlayerPose(msg);
  },
  onFireBroadcast(msg) {
    engine.handleFireBroadcast(msg);
  },
  onDamageEvent(msg) {
    engine.handleDamageEvent(msg);
  },
  onKillEvent(msg) {
    engine.handleKillEvent(msg);
    const wName = WEAPONS[msg.weapon].shortName;
    pushKillFeed(
      `${msg.killerName} [${wName}] 淘汰了 ${msg.victimName}`,
      msg.headshot
    );
  },
  onRespawnEvent(msg) {
    engine.handleRespawn(msg);
  },
  onQuickChat(msg) {
    pushChatFeed(msg.nickname, msg.color, msg.text);
  },
  onError(_code, message) {
    showToast(message);
  },
});

const engine = new SaltlineGameEngine(canvas, net, sound, {
  onHudUpdate(hud: HudTelemetry) {
    updateHudDisplay(hud);
  },
  onPointerLockChange(locked: boolean) {
    updatePauseOverlay(locked);
  },
  onHitmarker(damage: number, headshot: boolean) {
    hitmarkerEl.classList.remove('hidden');
    hitmarkerEl.classList.toggle('headshot', headshot);
    damagePopupEl.classList.remove('hidden');
    damagePopupEl.classList.toggle('headshot', headshot);
    damagePopupEl.textContent = headshot ? `爆头 -${damage}` : `-${damage}`;
    if (hitmarkerTimer) clearTimeout(hitmarkerTimer);
    hitmarkerTimer = setTimeout(() => {
      hitmarkerEl.classList.add('hidden');
      damagePopupEl.classList.add('hidden');
    }, 240);
  },
  onDamaged(angleRad: number) {
    damageVignetteEl.classList.add('flash');
    setTimeout(() => damageVignetteEl.classList.remove('flash'), 170);

    damageArcWrap.style.transform = `translate(-50%, -50%) rotate(${angleRad}rad)`;
    damageArcWrap.classList.add('visible');
    if (damageArcTimer) clearTimeout(damageArcTimer);
    damageArcTimer = setTimeout(
      () => damageArcWrap.classList.remove('visible'),
      550
    );
  },
  onQuickChatKey(index: number) {
    const preset = QUICK_CHAT_PRESETS[index];
    if (preset && currentRoom) {
      net.send({ type: 'quick_chat', phraseId: preset.id });
    }
  },
  onToggleGuide() {
    guideDrawerOpen = !guideDrawerOpen;
    refreshGuidePanels();
  },
  onActionEvent(action) {
    handlePlayerAction(action);
  },
});

function updatePauseOverlay(pointerLocked: boolean): void {
  if (!currentRoom) {
    pauseOverlay.classList.add('hidden');
    return;
  }
  const activePlay =
    currentRoom.phase === 'countdown' || currentRoom.phase === 'round_active';
  if (!activePlay) {
    pauseOverlay.classList.add('hidden');
    return;
  }
  const me = currentRoom.players.find((p) => p.id === net.playerId);
  if (!me?.alive) {
    pauseOverlay.classList.add('hidden');
    return;
  }
  pauseOverlay.classList.toggle('hidden', pointerLocked);
  pauseTitle.textContent =
    currentRoom.phase === 'countdown' ? '对局即将开始' : '点击进入第一人称瞄准';
  pauseDesc.textContent =
    '进入战场后按 [H] 可随时开关完整键位表，按 [Esc] 调出灵敏度与音量设置';
}

function updateHudDisplay(hud: HudTelemetry): void {
  hudHpBar.style.width = `${Math.max(0, Math.min(100, hud.hp))}%`;
  hudHpVal.textContent = String(hud.hp);
  hudShieldBar.style.width = `${Math.max(0, Math.min(100, hud.shield * 2))}%`;
  hudShieldVal.textContent = String(hud.shield);

  hudWeaponName.textContent = WEAPONS[hud.weapon].name;
  hudAmmoCur.textContent = String(hud.ammo);
  hudAmmoMax.textContent = String(hud.magSize);
  slotRifle.classList.toggle('active', hud.weapon === 'rifle');
  slotShotgun.classList.toggle('active', hud.weapon === 'shotgun');

  hudReloadWrap.classList.toggle('hidden', !hud.reloading);
  hudReloadBar.style.width = `${Math.round(hud.reloadProgress * 100)}%`;

  const gapPx = Math.round(6 + hud.crosshairSpread * 16);
  crosshairEl.style.setProperty('--ch-gap', `${gapPx}px`);
  const chOpacity = Math.max(0, 1 - hud.adsBlend * 1.25);
  crosshairEl.style.setProperty('--ch-opacity', chOpacity.toFixed(2));
  crosshairEl.classList.toggle('hidden', !hud.alive);

  // Contextual low-ammo / reload / beacon prompt below crosshair
  const lowAmmoThreshold = hud.weapon === 'shotgun' ? 1 : 6;
  if (!hud.alive || !hud.pointerLocked || currentRoom?.phase !== 'round_active') {
    hudContextPrompt.classList.add('hidden');
  } else if (hud.reloading) {
    hudContextPrompt.classList.remove('hidden');
    hudContextPrompt.classList.add('info');
    hudContextPrompt.textContent = '正在战术换弹...';
  } else if (hud.ammo === 0) {
    hudContextPrompt.classList.remove('hidden', 'info');
    hudContextPrompt.textContent = '弹匣已空！按 [R] 立即换弹';
  } else if (hud.ammo <= lowAmmoThreshold) {
    hudContextPrompt.classList.remove('hidden', 'info');
    hudContextPrompt.textContent = `弹药偏低（剩余 ${hud.ammo} 发）· 按 [R] 换弹`;
  } else if (currentRoom?.beacon.state === 'active') {
    hudContextPrompt.classList.remove('hidden');
    hudContextPrompt.classList.add('info');
    hudContextPrompt.textContent = '中路盐线信标已激活：站入黄圈 2.5s 得 +35 护盾与透视雷达';
  } else {
    hudContextPrompt.classList.add('hidden');
  }

  hudPingTag.textContent = `${Math.round(net.getRttMs())} ms`;
}

function renderRoomUI(): void {
  if (!currentRoom || !net.playerId) {
    screenEntry.classList.remove('hidden');
    screenLobby.classList.add('hidden');
    screenHud.classList.add('hidden');
    screenEnd.classList.add('hidden');
    return;
  }

  const room = currentRoom;
  const me = room.players.find((p) => p.id === net.playerId);

  screenEntry.classList.add('hidden');
  screenLobby.classList.toggle('hidden', room.phase !== 'lobby');
  screenEnd.classList.toggle('hidden', room.phase !== 'match_end');
  const inMatch =
    room.phase === 'countdown' ||
    room.phase === 'round_active' ||
    room.phase === 'round_end';
  screenHud.classList.toggle('hidden', !inMatch);

  if (room.phase === 'lobby') {
    lobbyRoomCode.textContent = room.roomCode;
    lobbyBotCmd.textContent = `pnpm bot ${room.roomCode} normal`;
    if (lanBaseUrl) {
      lobbyLanHint.classList.remove('hidden');
      lobbyLanHint.textContent = `局域网联机链接（同一 Wi-Fi 下的另一台电脑直接打开）：${lanBaseUrl}/?room=${room.roomCode}`;
    }

    // Mode pills
    const pills = lobbyModePills.querySelectorAll<HTMLButtonElement>('.pill');
    pills.forEach((btn) => {
      const m = btn.dataset.mode as GameMode;
      btn.classList.toggle('active', m === room.mode);
      btn.disabled = !me?.isHost;
    });

    // Roster (4 seats)
    const maxSeats = net.rules?.maxPlayers ?? 4;
    let html = '';
    for (let seat = 0; seat < maxSeats; seat++) {
      const p = room.players.find((pl) => pl.seatIndex === seat);
      if (!p) {
        html += `<div class="roster-card empty">
          <div class="roster-left">
            <span class="seat-dot" style="background:#475569"></span>
            <div>
              <div class="roster-name">空位 #${seat + 1}</div>
              <div class="roster-meta">等待玩家输入房间码加入</div>
            </div>
          </div>
          <span class="badge badge-wait">待加入</span>
        </div>`;
      } else {
        const selfTag = p.id === net.playerId ? '（你）' : '';
        const hostTag = p.isHost ? ' · 房主' : '';
        const badge = !p.connected
          ? '<span class="badge badge-offline">重连中</span>'
          : p.ready
            ? '<span class="badge badge-ready">已准备</span>'
            : '<span class="badge badge-wait">未准备</span>';
        html += `<div class="roster-card">
          <div class="roster-left">
            <span class="seat-dot" style="background:${p.color}"></span>
            <div>
              <div class="roster-name">${escapeHtml(p.nickname)}${selfTag}</div>
              <div class="roster-meta">${p.colorName}${hostTag} · ${p.pingMs} ms</div>
            </div>
          </div>
          ${badge}
        </div>`;
      }
    }
    lobbyRoster.innerHTML = html;

    const connected = room.players.filter((p) => p.connected);
    const readyCount = connected.filter((p) => p.ready).length;
    if (connected.length < 2) {
      lobbyStatusText.textContent =
        '当前只有 1 名玩家：点「复制本机链接」发给朋友，或点「+ 一键添加陪练」立即开打';
    } else {
      lobbyStatusText.textContent = `已准备 ${readyCount}/${connected.length} — 全员准备后自动开始 3 秒倒计时`;
    }

    const amReady = Boolean(me?.ready);
    btnToggleReady.textContent = amReady ? '取消准备' : '准备就绪';
    btnToggleReady.classList.toggle('ready-active', amReady);
  }

  if (inMatch) {
    hudRoomTag.textContent = `ROOM ${room.roomCode}`;
    const goal =
      room.mode === 'duel'
        ? net.rules?.duelRoundsToWin ?? 5
        : net.rules?.deathmatchKillsToWin ?? 10;
    hudModeBadge.textContent =
      room.mode === 'duel'
        ? `第 ${room.roundNumber} 回合 · 抢 ${goal}`
        : `经典死斗 · 先到 ${goal} 杀`;

    hudScores.innerHTML = room.players
      .map((p) => {
        const val = room.mode === 'duel' ? p.roundWins : p.kills;
        const deadStyle = !p.alive ? 'opacity:0.45;' : '';
        const offTag = !p.connected ? ' (掉线)' : '';
        return `<div class="score-pill" style="${deadStyle}">
          <span class="seat-dot" style="background:${p.color}"></span>
          <span>${escapeHtml(p.nickname)}${offTag}</span>
          <span class="score-num">${val}</span>
        </div>`;
      })
      .join('');

    // Beacon chip
    hudBeaconChip.className = 'beacon-chip';
    if (room.beacon.state === 'inactive') {
      const rem = room.beacon.activatesAt
        ? Math.max(
            0,
            Math.ceil((room.beacon.activatesAt - net.getServerNow()) / 1000)
          )
        : 0;
      hudBeaconChip.textContent = `盐线信标 ${rem}s 后激活`;
    } else if (room.beacon.state === 'active') {
      hudBeaconChip.classList.add('active');
      const pct = Math.round(room.beacon.progress * 100);
      hudBeaconChip.textContent =
        pct > 0 ? `信标占领中 ${pct}%` : '中央信标已激活！快去争夺';
    } else if (room.beacon.state === 'contested') {
      hudBeaconChip.classList.add('contested');
      hudBeaconChip.textContent = '中央信标争夺中！';
    } else {
      hudBeaconChip.classList.add('captured');
      const holder = room.players.find(
        (p) => p.id === room.beacon.holderPlayerId
      );
      hudBeaconChip.textContent = `信标已被 ${holder?.nickname ?? '干员'} 占领`;
    }

    // Center banners for countdown / round_end / dead respawn
    if (room.phase === 'countdown') {
      const rem = room.phaseEndsAt
        ? Math.max(1, Math.ceil((room.phaseEndsAt - net.getServerNow()) / 1000))
        : 3;
      hudCenterBanner.classList.remove('hidden');
      hudBannerTitle.textContent = String(rem);
      hudBannerSub.textContent = '全员就位 · 准备交火';
    } else if (room.phase === 'round_end') {
      const w = room.players.find((p) => p.id === room.lastRoundWinnerId);
      hudCenterBanner.classList.remove('hidden');
      hudBannerTitle.textContent = w
        ? `${w.nickname} 拿下本回合`
        : '本回合平局';
      hudBannerSub.textContent = `${room.lastRoundReason ?? ''} · 即将开启下一回合`;
    } else if (me && !me.alive) {
      hudCenterBanner.classList.remove('hidden');
      if (room.mode === 'deathmatch' && me.respawnAt) {
        const rem = Math.max(
          1,
          Math.ceil((me.respawnAt - net.getServerNow()) / 1000)
        );
        hudBannerTitle.textContent = '已阵亡';
        hudBannerSub.textContent = `${rem} 秒后重新部署...`;
      } else {
        hudBannerTitle.textContent = '观战视角';
        hudBannerSub.textContent = '等待本回合结束，下一回合将自动上场';
      }
    } else {
      hudCenterBanner.classList.add('hidden');
    }

    updatePauseOverlay(document.pointerLockElement === canvas);
  }

  refreshGuidePanels();

  if (room.phase === 'match_end') {
    const winner = room.players.find((p) => p.id === room.matchWinnerId);
    const iWon = winner?.id === net.playerId;
    endBadge.textContent =
      room.mode === 'duel' ? '决斗赛结算' : '死斗赛结算';
    endHeadline.textContent = iWon
      ? '胜利！你主宰了船坞'
      : winner
        ? `${winner.nickname} 获得胜利`
        : '平局结束';
    endSubline.textContent =
      '无需离开房间，双方点击“再来一局”即可立即开启新一轮对抗。';

    const sorted = [...room.players].sort((a, b) =>
      room.mode === 'duel'
        ? b.roundWins - a.roundWins || b.kills - a.kills
        : b.kills - a.kills
    );

    endStatsBody.innerHTML = sorted
      .map((p) => {
        const acc =
          p.shotsFired > 0
            ? `${Math.round((p.shotsHit / p.shotsFired) * 100)}%`
            : '0%';
        const primaryScore =
          room.mode === 'duel'
            ? `${p.roundWins} 胜 / ${p.kills} 杀`
            : `${p.kills} 杀`;
        const voteTag = p.rematchVoted
          ? '<span class="badge badge-ready">已同意</span>'
          : '<span class="badge badge-wait">等待中</span>';
        const isWin = p.id === room.matchWinnerId;
        return `<tr class="${isWin ? 'winner-row' : ''}">
          <td><span class="seat-dot" style="display:inline-block;margin-right:8px;background:${p.color}"></span>${escapeHtml(
            p.nickname
          )}${p.id === net.playerId ? '（你）' : ''}</td>
          <td><b>${primaryScore}</b></td>
          <td>${p.deaths}</td>
          <td>${p.headshots}</td>
          <td>${acc}</td>
          <td>${p.beaconsCaptured}</td>
          <td>${voteTag}</td>
        </tr>`;
      })
      .join('');

    const connected = room.players.filter((p) => p.connected);
    const voted = connected.filter((p) => p.rematchVoted).length;
    rematchStatus.textContent = `再来一局投票：${voted}/${connected.length}（全员同意后立刻重开）`;
    btnVoteRematch.textContent = me?.rematchVoted ? '取消重开投票' : '再来一局';
    btnVoteRematch.classList.toggle('ready-active', Boolean(me?.rematchVoted));
  }
}

// Live timer refresh (for countdown & round clock smooth ticking)
setInterval(() => {
  if (!currentRoom) return;
  const phase = currentRoom.phase;
  if (phase === 'round_active') {
    if (currentRoom.phaseEndsAt) {
      const rem = (currentRoom.phaseEndsAt - net.getServerNow()) / 1000;
      hudTimer.textContent = formatClock(rem);
    } else {
      const elapsed = (net.getServerNow() - currentRoom.phaseStartedAt) / 1000;
      hudTimer.textContent = formatClock(elapsed);
    }
    // Keep beacon countdown fresh
    if (
      currentRoom.beacon.state === 'inactive' &&
      currentRoom.beacon.activatesAt
    ) {
      const rem = Math.max(
        0,
        Math.ceil((currentRoom.beacon.activatesAt - net.getServerNow()) / 1000)
      );
      hudBeaconChip.textContent = `盐线信标 ${rem}s 后激活`;
    }
  } else if (phase === 'countdown' && currentRoom.phaseEndsAt) {
    const rem = Math.max(
      1,
      Math.ceil((currentRoom.phaseEndsAt - net.getServerNow()) / 1000)
    );
    hudBannerTitle.textContent = String(rem);
    hudTimer.textContent = `00:0${rem}`;
  }
}, 150);

// === UI Event Listeners ===
entryModePills.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.pill');
  if (!btn?.dataset.mode) return;
  selectedCreateMode = btn.dataset.mode as GameMode;
  entryModePills.querySelectorAll('.pill').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
});

lobbyModePills.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.pill');
  if (!btn?.dataset.mode || btn.disabled) return;
  net.send({ type: 'set_mode', mode: btn.dataset.mode as GameMode });
});

btnCreateRoom.addEventListener('click', () => {
  sound.unlock();
  const nick = inputNickname.value.trim() || `干员${Math.floor(10 + Math.random() * 89)}`;
  localStorage.setItem('saltline_nickname', nick);
  void net.createRoom(nick, selectedCreateMode);
});

btnJoinRoom.addEventListener('click', () => {
  sound.unlock();
  const code = inputRoomCode.value.trim().toUpperCase();
  if (code.length < 4) {
    showToast('请输入有效的 6 位房间码');
    return;
  }
  const nick = inputNickname.value.trim() || `干员${Math.floor(10 + Math.random() * 89)}`;
  localStorage.setItem('saltline_nickname', nick);
  void net.joinRoom(code, nick);
});

btnToggleReady.addEventListener('click', () => {
  sound.unlock();
  const me = currentRoom?.players.find((p) => p.id === net.playerId);
  net.send({ type: 'set_ready', ready: !me?.ready });
});

btnCopyLocal.addEventListener('click', async () => {
  if (!currentRoom) return;
  const link = `${window.location.origin}/?room=${currentRoom.roomCode}`;
  try {
    await navigator.clipboard.writeText(link);
    showToast('已复制本机邀请链接');
  } catch {
    showToast(link);
  }
});

btnCopyLan.addEventListener('click', async () => {
  if (!currentRoom || !lanBaseUrl) return;
  const link = `${lanBaseUrl}/?room=${currentRoom.roomCode}`;
  try {
    await navigator.clipboard.writeText(link);
    showToast('已复制局域网联机链接');
  } catch {
    showToast(link);
  }
});

btnCopyBot.addEventListener('click', async () => {
  if (!currentRoom) return;
  const cmd = `pnpm bot ${currentRoom.roomCode} normal`;
  try {
    await navigator.clipboard.writeText(cmd);
    showToast('已复制陪练命令，粘贴到新终端运行即可');
  } catch {
    showToast(cmd);
  }
});

btnSpawnBot.addEventListener('click', async () => {
  if (!currentRoom) return;
  const diff = selectBotDiff.value || 'normal';
  btnSpawnBot.disabled = true;
  try {
    const resp = await fetch(
      `/api/spawn-bot?room=${encodeURIComponent(currentRoom.roomCode)}&difficulty=${encodeURIComponent(diff)}`,
      { method: 'POST' }
    );
    const data = (await resp.json()) as { ok?: boolean; error?: string };
    if (resp.ok && data.ok) {
      showToast('陪练机器人正在通过独立 WebSocket 加入房间并自动准备！');
    } else {
      showToast(data.error || '添加陪练失败');
    }
  } catch {
    showToast('无法连接服务端，请确认 pnpm start 正在运行');
  } finally {
    setTimeout(() => {
      btnSpawnBot.disabled = false;
    }, 600);
  }
});

const leaveRoom = () => {
  net.disconnectAndLeave();
  currentRoom = null;
  engine.setIdentity(null);
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());
  renderRoomUI();
};

btnLeaveLobby.addEventListener('click', leaveRoom);
btnLeaveMatch.addEventListener('click', leaveRoom);

btnResumeLock.addEventListener('click', () => {
  engine.requestPointerLock();
});

canvas.addEventListener('click', () => {
  if (
    currentRoom &&
    (currentRoom.phase === 'round_active' || currentRoom.phase === 'countdown')
  ) {
    engine.requestPointerLock();
  }
});

rangeSens.addEventListener('input', () => {
  engine.setSensitivity(Number(rangeSens.value) * 0.001);
});

rangeVol.addEventListener('input', () => {
  sound.setVolume(Number(rangeVol.value));
});

btnMute.addEventListener('click', () => {
  const next = !sound.isMuted();
  sound.setMuted(next);
  btnMute.textContent = `静音：${next ? '开' : '关'}`;
});

let adsTogglePref = localStorage.getItem('saltline_ads_toggle') === '1';
function syncAdsModeUI(): void {
  engine.setAdsToggleMode(adsTogglePref);
  btnAdsMode.textContent = adsTogglePref
    ? '切换开镜（触控板）'
    : '右键按住 / E 切换';
}
syncAdsModeUI();
btnAdsMode.addEventListener('click', () => {
  adsTogglePref = !adsTogglePref;
  localStorage.setItem('saltline_ads_toggle', adsTogglePref ? '1' : '0');
  syncAdsModeUI();
});

let bloomPref = localStorage.getItem('saltline_bloom') !== '0';
function syncBloomUI(): void {
  engine.setBloomEnabled(bloomPref);
  btnBloomToggle.textContent = `辉光：${bloomPref ? '开' : '关'}`;
}
syncBloomUI();
btnBloomToggle.addEventListener('click', () => {
  bloomPref = !bloomPref;
  localStorage.setItem('saltline_bloom', bloomPref ? '1' : '0');
  syncBloomUI();
});

btnVoteRematch.addEventListener('click', () => {
  sound.unlock();
  const me = currentRoom?.players.find((p) => p.id === net.playerId);
  net.send({ type: 'vote_rematch', vote: !me?.rematchVoted });
});

btnReturnLobby.addEventListener('click', () => {
  net.send({ type: 'return_lobby' });
});

// === Initialization: Restore Nickname, URL Room Code, or Tab Resume Session ===
const savedNick = localStorage.getItem('saltline_nickname');
if (savedNick) inputNickname.value = savedNick;

const urlRoom = new URLSearchParams(window.location.search).get('room');
if (urlRoom) {
  inputRoomCode.value = urlRoom.trim().toUpperCase().slice(0, 6);
}

void loadNetworkInfo();

// Auto-resume if this tab refreshed during an active room session
const savedSession = net.getSavedSession();
if (savedSession && (!urlRoom || urlRoom.toUpperCase() === savedSession.roomCode)) {
  inputNickname.value = savedSession.nickname;
  void net.joinRoom(
    savedSession.roomCode,
    savedSession.nickname,
    savedSession.resumeToken
  );
}
