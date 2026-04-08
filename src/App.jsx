import { useReducer, useState, useEffect, useRef } from 'react';
import './index.css';

// ── Leaderboard Persistence ───────────────────────────────────

const LB_KEY_PREFIX = 'bank-or-bust-leaderboard';
const MAX_LB = 10;
const ROUND_OPTIONS = [10, 15, 20];

function lbKey(rounds) {
  return `${LB_KEY_PREFIX}-${rounds}`;
}

function loadLeaderboard(rounds) {
  try {
    const raw = localStorage.getItem(lbKey(rounds));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLeaderboard(lb, rounds) {
  try {
    localStorage.setItem(lbKey(rounds), JSON.stringify(lb));
  } catch { /* storage full or unavailable */ }
}

function updateLeaderboard(players, rounds, mode) {
  const lb = loadLeaderboard(rounds);
  let changed = false;
  for (const p of players) {
    if (p.totalScore <= 0) continue;
    const minScore = lb.length >= MAX_LB ? lb[lb.length - 1].score : -1;
    if (lb.length < MAX_LB || p.totalScore > minScore) {
      lb.push({
        name: p.name,
        score: p.totalScore,
        date: new Date().toLocaleDateString(),
        isBot: !!p.isBot,
        mode: mode || 'standard',
      });
      changed = true;
    }
  }
  if (changed) {
    lb.sort((a, b) => b.score - a.score);
    saveLeaderboard(lb.slice(0, MAX_LB), rounds);
  }
}

// ── Game Logic ────────────────────────────────────────────────

const INITIAL_STATE = {
  phase: 'setup',
  players: [
    { name: '', totalScore: 0, isBot: false },
    { name: '', totalScore: 0, isBot: false },
  ],
  totalRounds: 10,
  currentRound: 1,
  currentPlayerIndex: 0,
  roundStartPlayer: 0,
  roundTotal: 0,
  rollCount: 0,
  bankedPlayers: [],
  message: '',
  bustPlayer: null,
  chaosMode: false,
  horseMode: false,
  chaosNumber: null,
  chaosType: null,
  bustStreaks: [],
  totalBusts: [],
  penalty: null,
  phoneUsed: [],
};

function generateChaosEffect() {
  const pool = [3, 4, 5, 6, 8, 9, 10, 11];
  const number = pool[Math.floor(Math.random() * pool.length)];
  const type = Math.random() < 0.6 ? 'double' : 'bust';
  return { chaosNumber: number, chaosType: type };
}

function generateHorseEffect() {
  const pool = [3, 4, 5, 6, 8, 9, 10, 11];
  const number = pool[Math.floor(Math.random() * pool.length)];
  const r = Math.random();
  const type = r < 0.6 ? 'double' : r < 0.7 ? 'superDouble' : 'bust';
  return { chaosNumber: number, chaosType: type };
}

function generateFx(chaosMode, horseMode) {
  if (chaosMode) return generateChaosEffect();
  if (horseMode) return generateHorseEffect();
  return { chaosNumber: null, chaosType: null };
}

function getNextActivePlayer(players, bankedPlayers, currentIndex) {
  const n = players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (currentIndex + i) % n;
    if (!bankedPlayers.includes(idx)) return idx;
  }
  return -1;
}

function calculatePenalty(state, bustIdx) {
  if (!state.horseMode) return { penalty: null, newStreaks: state.bustStreaks, newTotalBusts: state.totalBusts };

  const newStreaks = state.bustStreaks.map((s, i) => (i === bustIdx ? s + 1 : 0));
  const newTotalBusts = state.totalBusts.map((t, i) => (i === bustIdx ? t + 1 : t));

  const streak = newStreaks[bustIdx];
  const total = newTotalBusts[bustIdx];
  const score = state.players[bustIdx].totalScore;
  let amount = 0;
  const reasons = [];

  if (streak >= 3) {
    const pct = Math.floor(score * 0.10);
    const a = Math.max(100, pct);
    amount += a;
    reasons.push(
      pct > 100
        ? `😰 ${streak} busts in a row! 10% of ${score} = −${a} pts`
        : `😰 ${streak} busts in a row! −${a} pts (min 100 or 10% of score)`
    );
  } else if (streak >= 2) {
    const pct = Math.floor(score * 0.05);
    const a = Math.max(50, pct);
    amount += a;
    reasons.push(
      pct > 50
        ? `😟 ${streak} busts in a row! 5% of ${score} = −${a} pts`
        : `😟 ${streak} busts in a row! −${a} pts (min 50 or 5% of score)`
    );
  }

  if (total >= 4) {
    const currentScore = score - amount;
    const pct = Math.floor(currentScore * 0.05);
    const a = Math.max(50, pct);
    amount += a;
    const label = total === 4 ? '4th' : `${total}th`;
    reasons.push(
      pct > 50
        ? `😢 ${label} bust this game! 5% of ${currentScore} = −${a} pts`
        : `😢 ${label} bust this game! −${a} pts (min 50 or 5% of score)`
    );
  }

  const penalty = amount > 0 ? { playerIndex: bustIdx, amount, reasons } : null;
  return { penalty, newStreaks, newTotalBusts };
}

function maybeRelocate(state) {
  if (!state.horseMode || Math.random() >= 0.25) return state.chaosNumber;
  const pool = [3, 4, 5, 6, 8, 9, 10, 11].filter(n => n !== state.chaosNumber);
  return pool[Math.floor(Math.random() * pool.length)];
}

function buildBust(state, newRollCount, message) {
  const bustIdx = state.currentPlayerIndex;
  const { penalty, newStreaks, newTotalBusts } = calculatePenalty(state, bustIdx);
  const players = penalty
    ? state.players.map((p, i) =>
        i === bustIdx ? { ...p, totalScore: Math.max(0, p.totalScore - penalty.amount) } : p
      )
    : state.players;

  return {
    ...state,
    phase: 'roundEnd',
    players,
    rollCount: newRollCount,
    roundTotal: 0,
    message,
    bustPlayer: bustIdx,
    bustStreaks: newStreaks,
    totalBusts: newTotalBusts,
    penalty,
  };
}

function gameReducer(state, action) {
  switch (action.type) {
    case 'ADD_PLAYER': {
      if (state.players.length >= 20) return state;
      return {
        ...state,
        players: [...state.players, { name: '', totalScore: 0, isBot: false }],
      };
    }

    case 'SET_BOT':
      return {
        ...state,
        players: state.players.map((p, i) =>
          i === action.index ? { ...p, isBot: action.isBot } : p
        ),
      };

    case 'REMOVE_PLAYER': {
      if (state.players.length <= 2) return state;
      return {
        ...state,
        players: state.players.filter((_, i) => i !== action.index),
      };
    }

    case 'UPDATE_NAME':
      return {
        ...state,
        players: state.players.map((p, i) =>
          i === action.index ? { ...p, name: action.name } : p
        ),
      };

    case 'SET_ROUNDS':
      return { ...state, totalRounds: action.rounds };

    case 'START_GAME': {
      const mode = action.mode || 'standard';
      const chaos = mode === 'chaos';
      const horse = mode === 'horse';
      const fx = generateFx(chaos, horse);
      const n = state.players.length;
      return {
        ...state,
        phase: 'playing',
        players: state.players.map((p, i) => ({
          ...p,
          name: p.name.trim() || `Player ${i + 1}`,
          totalScore: 0,
        })),
        currentRound: 1,
        currentPlayerIndex: 0,
        roundStartPlayer: 0,
        roundTotal: 0,
        rollCount: 0,
        bankedPlayers: [],
        message: '',
        bustPlayer: null,
        chaosMode: chaos,
        horseMode: horse,
        chaosNumber: fx.chaosNumber,
        chaosType: fx.chaosType,
        bustStreaks: Array(n).fill(0),
        totalBusts: Array(n).fill(0),
        penalty: null,
        phoneUsed: Array(n).fill(false),
      };
    }

    case 'ROLL': {
      const { number } = action;
      const name = state.players[state.currentPlayerIndex].name;
      const newRollCount = state.rollCount + 1;
      const safeThreshold = action.safeThreeRolls !== false ? 3 : state.players.length;

      if (state.rollCount < safeThreshold) {
        const addition = number === 7 ? 70 : number;
        let newTotal = state.roundTotal + addition;
        let msg = number === 7
          ? `${name} rolled a 7! +70!`
          : `${name} rolled ${number} (+${number})`;
        if (action.isDoubles && number !== 7) {
          newTotal *= 2;
          msg = `${name} rolled double ${number / 2}s! (+${number}) Total doubled to ${newTotal}!`;
        }
        const next = getNextActivePlayer(
          state.players, state.bankedPlayers, state.currentPlayerIndex
        );
        return {
          ...state,
          roundTotal: newTotal,
          rollCount: newRollCount,
          currentPlayerIndex: next,
          message: msg,
          bustPlayer: null,
          penalty: null,
        };
      }

      if (number === 7) {
        return buildBust(state, newRollCount, `${name} rolled a 7! BUST!`);
      }

      const isSpecialHit = (state.chaosMode || state.horseMode) && number === state.chaosNumber;

      if (isSpecialHit && state.chaosType === 'bust') {
        if (state.chaosMode) {
          return buildBust(state, newRollCount, `${name} rolled ${number}! CHAOS BUST!`);
        }
        return buildBust(state, newRollCount, `Cowboy down! ${name} rolled ${number}!`);
      }

      if (isSpecialHit && state.chaosType === 'double') {
        const doubled = state.roundTotal * 2;
        const next = getNextActivePlayer(
          state.players, state.bankedPlayers, state.currentPlayerIndex
        );
        const msg = state.chaosMode
          ? `${name} rolled ${number}! CHAOS DOUBLE! Total is now ${doubled}!`
          : `Giddy up! ${name} rolled ${number}! Total doubled to ${doubled}!`;
        return {
          ...state,
          roundTotal: doubled,
          rollCount: newRollCount,
          currentPlayerIndex: next,
          message: msg,
          bustPlayer: null,
          penalty: null,
          chaosNumber: maybeRelocate(state),
        };
      }

      let newTotal = state.roundTotal + number;
      let msg = `${name} rolled ${number} (+${number})`;
      if (action.isDoubles) {
        newTotal *= 2;
        msg = `${name} rolled double ${number / 2}s! (+${number}) Total doubled to ${newTotal}!`;
      }
      const next = getNextActivePlayer(
        state.players, state.bankedPlayers, state.currentPlayerIndex
      );
      return {
        ...state,
        roundTotal: newTotal,
        rollCount: newRollCount,
        currentPlayerIndex: next,
        message: msg,
        bustPlayer: null,
        penalty: null,
        chaosNumber: maybeRelocate(state),
      };
    }

    case 'DOUBLES': {
      const name = state.players[state.currentPlayerIndex].name;
      const isSuperDouble = state.horseMode && state.chaosType === 'superDouble';
      const multiplier = isSuperDouble ? 4 : 2;
      const newTotal = state.roundTotal * multiplier;
      const next = getNextActivePlayer(
        state.players, state.bankedPlayers, state.currentPlayerIndex
      );
      const msg = isSuperDouble
        ? `YEEHAW! ${name} rolled DOUBLES! Total times 4 is ${newTotal}!`
        : `${name} rolled DOUBLES! Total doubled to ${newTotal}!`;
      return {
        ...state,
        roundTotal: newTotal,
        rollCount: state.rollCount + 1,
        currentPlayerIndex: next,
        message: msg,
        bustPlayer: null,
        penalty: null,
      };
    }

    case 'BANK': {
      const idx = action.playerIndex !== undefined
        ? action.playerIndex
        : state.currentPlayerIndex;
      const name = state.players[idx].name;
      const amount = state.roundTotal;
      const newPlayers = state.players.map((p, i) =>
        i === idx ? { ...p, totalScore: p.totalScore + amount } : p
      );
      const newBanked = [...state.bankedPlayers, idx];

      if (newBanked.length === state.players.length) {
        return {
          ...state,
          phase: 'roundEnd',
          players: newPlayers,
          bankedPlayers: newBanked,
          message: `${name} banked ${amount}! All players banked!`,
          bustPlayer: null,
          bustStreaks: state.horseMode ? state.bustStreaks.map(() => 0) : state.bustStreaks,
          penalty: null,
        };
      }

      if (idx === state.currentPlayerIndex) {
        const next = getNextActivePlayer(state.players, newBanked, idx);
        return {
          ...state,
          players: newPlayers,
          bankedPlayers: newBanked,
          currentPlayerIndex: next,
          message: `${name} banked ${amount}!`,
          bustPlayer: null,
          penalty: null,
        };
      }

      return {
        ...state,
        players: newPlayers,
        bankedPlayers: newBanked,
        message: `${name} banked ${amount}!`,
        bustPlayer: null,
        penalty: null,
      };
    }

    case 'NEXT_ROUND': {
      if (state.currentRound >= state.totalRounds) {
        return { ...state, phase: 'gameOver' };
      }
      const nextStarter = (state.roundStartPlayer + 1) % state.players.length;
      const fx = generateFx(state.chaosMode, state.horseMode);
      return {
        ...state,
        phase: 'playing',
        currentRound: state.currentRound + 1,
        currentPlayerIndex: nextStarter,
        roundStartPlayer: nextStarter,
        roundTotal: 0,
        rollCount: 0,
        bankedPlayers: [],
        message: '',
        bustPlayer: null,
        chaosNumber: fx.chaosNumber,
        chaosType: fx.chaosType,
        penalty: null,
      };
    }

    case 'PHONE_A_FRIEND': {
      const pu = state.phoneUsed.length ? state.phoneUsed : Array(state.players.length).fill(false);
      return {
        ...state,
        phoneUsed: pu.map((v, i) =>
          i === state.currentPlayerIndex ? true : v
        ),
      };
    }

    case 'REMATCH': {
      const fx = generateFx(state.chaosMode, state.horseMode);
      const n = state.players.length;
      return {
        ...state,
        phase: 'playing',
        players: state.players.map((p) => ({ ...p, totalScore: 0 })),
        currentRound: 1,
        currentPlayerIndex: 0,
        roundStartPlayer: 0,
        roundTotal: 0,
        rollCount: 0,
        bankedPlayers: [],
        message: '',
        bustPlayer: null,
        chaosNumber: fx.chaosNumber,
        chaosType: fx.chaosType,
        bustStreaks: Array(n).fill(0),
        totalBusts: Array(n).fill(0),
        penalty: null,
        phoneUsed: Array(n).fill(false),
      };
    }

    case 'RESET':
      return {
        phase: 'setup',
        players: [
          { name: '', totalScore: 0, isBot: false },
          { name: '', totalScore: 0, isBot: false },
        ],
        totalRounds: 10,
        currentRound: 1,
        currentPlayerIndex: 0,
        roundStartPlayer: 0,
        roundTotal: 0,
        rollCount: 0,
        bankedPlayers: [],
        message: '',
        bustPlayer: null,
        chaosMode: false,
        horseMode: false,
        chaosNumber: null,
        chaosType: null,
        bustStreaks: [],
        totalBusts: [],
        penalty: null,
        phoneUsed: [],
      };

    default:
      return state;
  }
}

// ── Bot Strategy ──────────────────────────────────────────────

const DICE_PROBS = { 2:1, 3:2, 4:3, 5:4, 6:5, 7:6, 8:5, 9:4, 10:3, 11:2, 12:1 };

function shouldBotBank(state, settings) {
  const roundTotal = state.roundTotal;
  if (roundTotal <= 0) return false;

  const playerIdx = state.currentPlayerIndex;
  const myScore = state.players[playerIdx].totalScore;
  const roundsLeft = state.totalRounds - state.currentRound;
  const isFinalRound = roundsLeft === 0;
  const specialMode = state.chaosMode || state.horseMode;
  const totalRounds = state.totalRounds;
  const roundFraction = roundsLeft / totalRounds; // 1.0 = start, 0.0 = final

  const otherScores = state.players.filter((_, i) => i !== playerIdx).map(p => p.totalScore);
  const maxOther = otherScores.length > 0 ? Math.max(...otherScores) : 0;
  const gap = myScore - maxOther;
  const wouldLead = (myScore + roundTotal) > maxOther;

  // Final round: never bank unless it puts us in first place
  if (isFinalRound && !wouldLead) return false;
  if (isFinalRound && wouldLead) return true;

  // Bust probability based on 2d6 distribution
  let bustWeight = DICE_PROBS[7];
  if (specialMode && state.chaosType === 'bust' && state.chaosNumber) {
    bustWeight += DICE_PROBS[state.chaosNumber] || 0;
  }
  const bustProb = bustWeight / 36;

  // Double upside: nudges the bot to keep rolling, but capped so it doesn't dominate
  let doubleBonus = 0;
  const hasDoubleUpside = specialMode &&
    (state.chaosType === 'double' || state.chaosType === 'superDouble');

  if (specialMode && state.chaosNumber) {
    const specialProb = (DICE_PROBS[state.chaosNumber] || 0) / 36;
    if (state.chaosType === 'double') {
      doubleBonus = specialProb * Math.min(roundTotal, 80);
    } else if (state.chaosType === 'superDouble') {
      doubleBonus = (1 / 6) * Math.min(roundTotal, 120);
    }
  }
  if (!settings.needDice && state.chaosType !== 'superDouble') {
    doubleBonus += (1 / 6) * Math.min(roundTotal, 60);
  }

  const avgGain = 7;
  const evContinue = (1 - bustProb) * avgGain + doubleBonus - bustProb * roundTotal;

  // Baseline bank target: how big a pot justifies banking?
  // Starts moderate, rises as the game progresses (fewer rounds = each pot matters more)
  let bankTarget = 50 + (1 - roundFraction) * 50; // 50 early game → 100 late game

  // Position adjustments
  if (gap < 0) {
    // Behind: how far we need to catch up per round
    const deficit = Math.abs(gap);
    const catchUpPerRound = roundsLeft > 0 ? deficit / roundsLeft : deficit;

    if (roundsLeft >= 5) {
      // Plenty of rounds: bank decent pots to build a base and stay in the game
      bankTarget = 40 + catchUpPerRound * 0.5;
    } else if (roundsLeft >= 3) {
      // Getting tight: raise the bar — need bigger pots to justify banking
      bankTarget = 60 + catchUpPerRound * 0.8;
    } else {
      // Desperate: only bank if it makes a real dent
      bankTarget = 80 + catchUpPerRound;
    }

    // Double upside: raise the target a bit (worth a few more rolls) but not infinitely
    if (hasDoubleUpside) bankTarget *= 1.3;

  } else {
    // Ahead: protect the lead; bank earlier as lead shrinks or game progresses
    bankTarget = 40 + Math.max(0, 30 - gap / 5);
    if (roundsLeft <= 3) bankTarget = Math.max(30, bankTarget - 15);
    if (hasDoubleUpside) bankTarget *= 1.15;
  }

  // If the pot exceeds the bank target, bank it
  if (roundTotal >= bankTarget) return true;

  // Horse mode: bust streak penalties make busting costlier
  if (state.horseMode) {
    const streak = state.bustStreaks?.[playerIdx] || 0;
    const totalBusts = state.totalBusts?.[playerIdx] || 0;
    let penaltyPressure = 0;
    if (streak >= 2) penaltyPressure = 20;
    else if (streak >= 1) penaltyPressure = 8;
    if (totalBusts >= 3) penaltyPressure += 8;
    if (hasDoubleUpside) penaltyPressure *= 0.6;
    // Lower the bank target when penalties loom
    if (roundTotal >= bankTarget - penaltyPressure) return true;
  }

  // EV fallback: if expected value of continuing is clearly negative, bank
  if (evContinue < 0 && roundTotal >= 30) return true;

  // Last active player with a decent pot and in the lead — no need to risk it
  const activePlayers = state.players.filter((_, i) => !state.bankedPlayers.includes(i)).length;
  if (activePlayers <= 1 && roundTotal >= 50 && gap >= 0) return true;

  return false;
}

// ── Phone a Friend Analysis ───────────────────────────────────

function phoneAFriendAnalysis(state, settings) {
  const playerIdx = state.currentPlayerIndex;
  const player = state.players[playerIdx];
  const myScore = player.totalScore;
  const roundTotal = state.roundTotal;
  const roundsLeft = state.totalRounds - state.currentRound;
  const isFinalRound = roundsLeft === 0;
  const specialMode = state.chaosMode || state.horseMode;

  const sorted = [...state.players]
    .map((p, i) => ({ name: p.name, score: p.totalScore, idx: i }))
    .sort((a, b) => b.score - a.score);
  const rank = sorted.findIndex(p => p.idx === playerIdx) + 1;
  const leader = sorted[0];
  const maxOther = Math.max(...state.players.filter((_, i) => i !== playerIdx).map(p => p.totalScore));
  const gap = myScore - maxOther;
  const scoreIfBank = myScore + roundTotal;
  const wouldLead = scoreIfBank > maxOther;

  let bustWeight = DICE_PROBS[7];
  if (specialMode && state.chaosType === 'bust' && state.chaosNumber) {
    bustWeight += DICE_PROBS[state.chaosNumber] || 0;
  }
  const bustProb = bustWeight / 36;
  const bustPct = Math.round(bustProb * 100);

  const lines = [];
  const reasons = [];

  // Position summary
  if (rank === 1) {
    lines.push(`📊 You're in 1st place with ${myScore} pts.`);
    if (sorted.length > 1) lines.push(`2nd place (${sorted[1].name}) has ${sorted[1].score} pts — you lead by ${myScore - sorted[1].score}.`);
  } else {
    lines.push(`📊 You're in ${rank}${rank === 2 ? 'nd' : rank === 3 ? 'rd' : 'th'} place with ${myScore} pts.`);
    lines.push(`${leader.name} leads with ${leader.score} pts — you're ${Math.abs(gap)} behind.`);
  }

  lines.push(`🎯 Round total on the line: ${roundTotal} pts.`);
  if (wouldLead) lines.push(`💡 Banking now would put you in 1st with ${scoreIfBank} pts!`);

  // Rounds context
  if (isFinalRound) {
    lines.push(`⏰ This is the FINAL ROUND — no more chances after this.`);
  } else {
    lines.push(`⏰ ${roundsLeft} round${roundsLeft > 1 ? 's' : ''} left after this one.`);
  }

  // Risk assessment
  let riskLine = `⚠️ Bust chance: ${bustPct}% each roll (7`;
  if (specialMode && state.chaosType === 'bust' && state.chaosNumber) {
    riskLine += ` + ${state.chaosNumber}`;
  }
  riskLine += ` = bust).`;
  lines.push(riskLine);

  // Doubles & special opportunities
  const doublesProb = 17; // 6/36 ≈ 17% chance of rolling doubles on 2d6
  let totalDoubleChance = 0;
  let doubleDetail = '';

  if (!settings.needDice) {
    totalDoubleChance += doublesProb;
    doubleDetail = `🎯 Regular doubles (any matching pair): ${doublesProb}% chance → doubles the round total to ${roundTotal * 2}.`;
    lines.push(doubleDetail);
  }

  if (specialMode && state.chaosType === 'double' && state.chaosNumber) {
    const specialProb = Math.round(((DICE_PROBS[state.chaosNumber] || 0) / 36) * 100);
    totalDoubleChance += specialProb;
    const modeLabel = state.chaosMode ? 'Chaos Double' : 'Giddy up';
    lines.push(`✨ ${modeLabel} on ${state.chaosNumber} (${specialProb}% chance) would also double your ${roundTotal} to ${roundTotal * 2}!`);
  }
  if (specialMode && state.chaosType === 'superDouble') {
    lines.push(`🏇 YEEHAW is active — rolling doubles (${doublesProb}% chance) would multiply the total ×4 to ${roundTotal * 4}!`);
    totalDoubleChance += doublesProb;
  }

  if (settings.needDice) {
    lines.push(`🎯 Dice doubles (any matching pair): ${doublesProb}% chance → auto-doubles the round total to ${roundTotal * 2}.`);
    totalDoubleChance += doublesProb;
  }

  if (totalDoubleChance > 0 && totalDoubleChance !== doublesProb) {
    lines.push(`📈 Combined double/multiply chance: ~${Math.min(totalDoubleChance, 100)}% per roll.`);
  }

  // Horse penalties
  if (state.horseMode) {
    const streak = state.bustStreaks?.[playerIdx] || 0;
    const totalBusts = state.totalBusts?.[playerIdx] || 0;
    if (streak >= 1) {
      const nextPenalty = streak >= 2
        ? `the greater of 100 pts or 10% of your score`
        : `the greater of 50 pts or 5% of your score`;
      lines.push(`🐎 You've busted ${streak} round${streak > 1 ? 's' : ''} in a row. Another bust means a penalty of ${nextPenalty}.`);
    }
    if (totalBusts >= 3) {
      lines.push(`📉 ${totalBusts} total busts this game — each additional bust carries an extra penalty.`);
    }
  }

  // Decision — factor in doubles likelihood vs bust risk
  lines.push('');
  const doublesEdge = totalDoubleChance > bustPct;
  const bigDoubleUpside = totalDoubleChance >= 25;

  if (isFinalRound) {
    if (wouldLead) {
      reasons.push('Banking secures 1st place on the final round.');
      lines.push(`✅ VERDICT: BANK IT! ${reasons[0]}`);
    } else {
      const needed = maxOther - myScore - roundTotal + 1;
      const dblHelp = totalDoubleChance > 0
        ? ` You have a ${totalDoubleChance}% chance of doubling — that could close the gap fast.`
        : '';
      reasons.push(`You need ${needed} more to take the lead. This is your last chance — keep rolling.${dblHelp}`);
      lines.push(`🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`);
    }
  } else if (gap >= 0 && roundTotal >= 40 && !doublesEdge) {
    reasons.push(`You're ahead and ${roundTotal} pts is a solid haul. Lock it in and protect your lead.`);
    lines.push(`✅ VERDICT: BANK IT! ${reasons[0]}`);
  } else if (gap >= 0 && roundTotal >= 40 && doublesEdge && roundTotal < 100) {
    reasons.push(`You're ahead with ${roundTotal} pts, but your ${totalDoubleChance}% double chance outweighs the ${bustPct}% bust risk. One more roll could pay off big.`);
    lines.push(`🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`);
  } else if (gap >= 0 && roundTotal >= 100) {
    reasons.push(`${roundTotal} pts is a massive pot. Even with a ${totalDoubleChance}% double chance, protecting this lead is the smart play.`);
    lines.push(`✅ VERDICT: BANK IT! ${reasons[0]}`);
  } else if (gap < 0 && wouldLead && !bigDoubleUpside) {
    reasons.push(`Banking takes you to 1st with ${roundsLeft} round${roundsLeft > 1 ? 's' : ''} still to play. Secure the lead.`);
    lines.push(`✅ VERDICT: BANK IT! ${reasons[0]}`);
  } else if (gap < 0 && wouldLead && bigDoubleUpside && roundTotal < 80) {
    reasons.push(`Banking takes the lead, but with a ${totalDoubleChance}% double chance you could build a bigger cushion. Worth one more roll.`);
    lines.push(`🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`);
  } else if (gap < 0 && roundTotal < Math.abs(gap) * 0.4 && roundsLeft <= 3) {
    const dblNote = totalDoubleChance > 0
      ? ` Your ${totalDoubleChance}% double chance could help close the gap faster.`
      : '';
    reasons.push(`${roundTotal} pts barely dents the ${Math.abs(gap)}-pt gap with only ${roundsLeft} rounds left. Push for more.${dblNote}`);
    lines.push(`🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`);
  } else if (doublesEdge && roundTotal >= 20 && roundTotal < 120) {
    reasons.push(`Your ${totalDoubleChance}% double chance beats the ${bustPct}% bust risk. The odds favor rolling.`);
    lines.push(`🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`);
  } else if (roundTotal >= 60 && bustProb >= 0.2 && !doublesEdge) {
    reasons.push(`${roundTotal} pts at risk with a ${bustPct}% bust chance and only ${totalDoubleChance}% double odds. The risk outweighs the reward.`);
    lines.push(`✅ VERDICT: BANK IT! ${reasons[0]}`);
  } else if (roundTotal < 30) {
    const dblNote = totalDoubleChance > 0
      ? ` Plus a ${totalDoubleChance}% chance to double it.`
      : '';
    reasons.push(`Only ${roundTotal} pts on the line — not much to lose.${dblNote} Build it up.`);
    lines.push(`🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`);
  } else if (gap < 0 && roundsLeft >= 4) {
    reasons.push(`You're behind but have ${roundsLeft} rounds to catch up. Bank this ${roundTotal} to stay in the game.`);
    lines.push(`✅ VERDICT: BANK IT! ${reasons[0]}`);
  } else {
    const dblContext = doublesEdge
      ? `But your ${totalDoubleChance}% double chance is favorable — worth one more roll.`
      : `With ${bustPct}% bust odds, banking is the safer play.`;
    reasons.push(`The risk-reward is balanced. ${dblContext}`);
    lines.push(doublesEdge
      ? `🔥 VERDICT: KEEP ROLLING! ${reasons[0]}`
      : `✅ VERDICT: BANK IT! ${reasons[0]}`);
  }

  return lines.join('\n');
}

// ── Setup Screen ──────────────────────────────────────────────

function SetupScreen({ state, dispatch, settings, onUpdateSettings, onShowLeaderboard, onShowSettings }) {
  return (
    <main className="screen setup-screen" aria-label="Game setup">
      <div className="logo" aria-hidden="true">
        <div className="logo-dice">🎲</div>
        <h1>Bank or Bust</h1>
        <p className="tagline">Roll the dice. Push your luck.</p>
      </div>

      <nav className="setup-nav" aria-label="Game navigation">
        <button className="btn-leaderboard" onClick={onShowLeaderboard}>
          <span aria-hidden="true">🏆 </span>Top 10
        </button>
        <button className="btn-settings" onClick={onShowSettings}>
          <span aria-hidden="true">📖 </span>How to Play
        </button>
      </nav>

      <section className="card" aria-label="Player setup">
        <div className="card-header">
          <h2>Players</h2>
          <span className="badge" aria-label={`${state.players.length} of 20 players`}>
            {state.players.length} / 20
          </span>
        </div>
        <div className="player-list" role="list">
          {state.players.map((player, i) => (
            <div key={i} className="player-input-row" role="listitem">
              <span className="player-number" aria-hidden="true">{i + 1}</span>
              <input
                type="text"
                placeholder={player.isBot ? `Bot ${i + 1}` : `Player ${i + 1}`}
                value={player.name}
                aria-label={`Name for player ${i + 1}`}
                onChange={(e) =>
                  dispatch({ type: 'UPDATE_NAME', index: i, name: e.target.value })
                }
              />
              <button
                className={`bot-toggle ${player.isBot ? 'bot-on' : ''}`}
                onClick={() => dispatch({ type: 'SET_BOT', index: i, isBot: !player.isBot })}
                role="switch"
                aria-checked={player.isBot}
                aria-label={`Toggle bot for player ${i + 1}`}
              >
                🤖
              </button>
              {state.players.length > 2 && (
                <button
                  className="btn-icon btn-remove"
                  onClick={() => dispatch({ type: 'REMOVE_PLAYER', index: i })}
                  aria-label={`Remove player ${i + 1}`}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
        {state.players.length < 20 && (
          <button
            className="btn-add"
            onClick={() => dispatch({ type: 'ADD_PLAYER' })}
          >
            + Add Player
          </button>
        )}
      </section>

      <section className="card" aria-label="Round selection">
        <h2 className="card-title">Rounds</h2>
        <div className="round-selector" role="radiogroup" aria-label="Number of rounds">
          {[10, 15, 20].map((r) => (
            <button
              key={r}
              className={`round-option ${state.totalRounds === r ? 'active' : ''}`}
              role="radio"
              aria-checked={state.totalRounds === r}
              onClick={() => dispatch({ type: 'SET_ROUNDS', rounds: r })}
            >
              {r}
            </button>
          ))}
        </div>
      </section>

      <div className="card dice-toggle-card">
        <div className="setting-row">
          <div className="setting-info">
            <span className="setting-label" id="setup-dice-label">
              <span aria-hidden="true">🎲 </span>Need Dice?
            </span>
            <span className="setting-desc" id="setup-dice-desc">
              {settings.needDice
                ? 'Roll virtual dice — just tap Roll'
                : 'Roll your own and enter the results'}
            </span>
          </div>
          <button
            className={`toggle ${settings.needDice ? 'toggle-on' : ''}`}
            onClick={() => onUpdateSettings({ ...settings, needDice: !settings.needDice })}
            role="switch"
            aria-checked={settings.needDice}
            aria-labelledby="setup-dice-label"
            aria-describedby="setup-dice-desc"
          >
            <span className="toggle-knob" />
          </button>
        </div>
      </div>

      <div className="mode-buttons" role="group" aria-label="Game mode selection">
        <button
          className="btn-primary btn-standard"
          onClick={() => dispatch({ type: 'START_GAME', mode: 'standard' })}
        >
          <span aria-hidden="true">🎲 </span>Standard
        </button>
        <div className="mode-row">
          <button
            className="btn-primary btn-chaos"
            onClick={() => dispatch({ type: 'START_GAME', mode: 'chaos' })}
          >
            <span aria-hidden="true">😈 </span>Chaos
          </button>
          <button
            className="btn-primary btn-horse"
            onClick={() => dispatch({ type: 'START_GAME', mode: 'horse' })}
            aria-label="Horse mode"
          >
            <span aria-hidden="true">🇰🇿</span>🐴<span aria-hidden="true">🇰🇬</span>
          </button>
        </div>
      </div>
    </main>
  );
}

// ── Emoji Rain (temporary falling emojis) ─────────────────────

function EmojiRain({ emojis, count = 20, flipIndices }) {
  const items = Array.from({ length: count }, (_, i) => {
    const emojiIdx = i % emojis.length;
    const emoji = emojis[emojiIdx];
    const shouldFlip = flipIndices && flipIndices.includes(emojiIdx);
    const left = Math.random() * 96 + 2;
    const delay = Math.random() * 1.5;
    const duration = 1.8 + Math.random() * 1.4;
    const size = 18 + Math.random() * 14;
    const drift = (Math.random() - 0.5) * 60;
    return (
      <span key={i} className={`rain-drop${shouldFlip ? ' rain-flip' : ''}`} style={{
        left: `${left}%`,
        fontSize: `${size}px`,
        animationDelay: `${delay}s`,
        animationDuration: `${duration}s`,
        '--rain-drift': `${drift}px`,
      }}>{emoji}</span>
    );
  });
  return <div className="rain-container" aria-hidden="true">{items}</div>;
}

function useEmojiRain(message, rollCount) {
  const [rain, setRain] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!message) return;
    let emojis = null;
    if (message.includes('Giddy up')) emojis = ['🐴'];
    else if (message.includes('YEEHAW')) emojis = ['🏇'];
    else if (message.includes('CHAOS DOUBLE')) emojis = ['💵', '💰', '💲', '🤑'];
    if (!emojis) return;

    setRain(emojis);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setRain(null), 3500);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [message, rollCount]);

  return rain;
}

// ── Game Screen ───────────────────────────────────────────────

const DICE_FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function GameScreen({ state, dispatch, settings }) {
  const safeThreshold = settings.safeThreeRolls !== false ? 3 : state.players.length;
  const dangerZone = state.rollCount >= safeThreshold;
  const currentPlayer = state.players[state.currentPlayerIndex];
  const isCurrentBot = currentPlayer.isBot;
  const numbers = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const specialMode = state.chaosMode || state.horseMode;
  const [diceRoll, setDiceRoll] = useState(null);
  const [phoneAdvice, setPhoneAdvice] = useState(null);
  const canPhone = specialMode && dangerZone && !isCurrentBot
    && !(state.phoneUsed?.[state.currentPlayerIndex]);

  function handleDiceRoll() {
    const die1 = Math.floor(Math.random() * 6) + 1;
    const die2 = Math.floor(Math.random() * 6) + 1;
    setDiceRoll({ die1, die2 });
    dispatch({
      type: 'ROLL',
      number: die1 + die2,
      safeThreeRolls: settings.safeThreeRolls,
      isDoubles: die1 === die2,
    });
  }

  function toastClass() {
    const m = state.message;
    if (m.includes('Cowboy down')) return 'toast-horse-bust';
    if (m.includes('Giddy up') || m.includes('YEEHAW')) return 'toast-horse-double';
    if (m.includes('CHAOS BUST')) return 'toast-chaos-bust';
    if (m.includes('CHAOS DOUBLE')) return 'toast-chaos-double';
    if (state.bustPlayer !== null) return 'toast-bust';
    if (m.includes('DOUBLES')) return 'toast-doubles';
    if (m.includes('banked')) return 'toast-bank';
    if (m.includes('+70')) return 'toast-lucky';
    return 'toast-normal';
  }

  function keyAriaLabel(num, { isDangerSeven, isLuckySeven, isChaosDouble, isChaosBust, isHorseDouble, isHorseBust, isDisabled }) {
    if (isDisabled) return `${num}, disabled`;
    if (isDangerSeven) return 'Roll 7, bust risk';
    if (isLuckySeven) return 'Roll 7, plus 70 points';
    if (isChaosDouble) return `Roll ${num}, chaos double`;
    if (isChaosBust) return `Roll ${num}, chaos bust risk`;
    if (isHorseDouble) return `Roll ${num}, cowboy double`;
    if (isHorseBust) return `Roll ${num}, cowboy bust risk`;
    return `Roll ${num}`;
  }

  const modeName = state.chaosMode ? 'Chaos mode' : state.horseMode ? 'Horse mode' : '';
  const rainEmojis = useEmojiRain(state.message, state.rollCount);

  useEffect(() => {
    if (state.phase !== 'playing') return;
    if (!isCurrentBot) return;
    if (state.bankedPlayers.includes(state.currentPlayerIndex)) return;

    const timer = setTimeout(() => {
      const inDanger = state.rollCount >= (settings.safeThreeRolls !== false ? 3 : state.players.length);

      if (inDanger && shouldBotBank(state, settings)) {
        dispatch({ type: 'BANK' });
        return;
      }

      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const sum = d1 + d2;
      const rolledDoubles = d1 === d2;

      if (settings.needDice) {
        setDiceRoll({ die1: d1, die2: d2 });
        dispatch({
          type: 'ROLL', number: sum,
          safeThreeRolls: settings.safeThreeRolls,
          isDoubles: rolledDoubles,
        });
      } else if (rolledDoubles && inDanger && state.roundTotal > sum) {
        dispatch({ type: 'DOUBLES' });
      } else {
        dispatch({ type: 'ROLL', number: sum, safeThreeRolls: settings.safeThreeRolls });
      }
    }, 800);

    return () => clearTimeout(timer);
  }, [state.currentPlayerIndex, state.rollCount, state.phase]);

  return (
    <main className="screen game-screen" aria-label="Game in progress">
      {rainEmojis && <EmojiRain key={state.rollCount} emojis={rainEmojis} />}
      <div className="game-bar" role="banner">
        <span className="game-bar-item">
          Round {state.currentRound}/{state.totalRounds}
        </span>
        <span
          className={`zone-badge ${dangerZone ? 'danger' : 'safe'}`}
          role="status"
          aria-label={dangerZone ? 'Danger zone active' : `Safe zone, ${safeThreshold - state.rollCount} safe rolls remaining`}
        >
          {dangerZone ? '⚠ DANGER' : `✓ SAFE (${safeThreshold - state.rollCount})`}
        </span>
        {state.chaosMode && <span className="zone-badge chaos" aria-label="Chaos mode active" role="img">😈</span>}
        {state.horseMode && <span className="zone-badge horse" aria-label="Horse mode active" role="img">🐴</span>}
        <span className="game-bar-item">Roll #{state.rollCount + 1}</span>
      </div>

      <div className={`turn-indicator ${isCurrentBot ? 'turn-bot' : ''}`}>
        <span className="turn-label" id="turn-label">
          {isCurrentBot ? '🤖 Bot Rolling' : 'Rolling'}
        </span>
        <span className="turn-name" aria-labelledby="turn-label">{currentPlayer.name}</span>
      </div>

      <div className="total-display" aria-label={`Round total: ${state.roundTotal}`}>
        <span className="total-label">Round Total</span>
        <span className={`total-value ${dangerZone ? 'danger-glow' : ''}`} aria-live="polite">
          {state.roundTotal}
        </span>
      </div>

      {state.message && (
        <div key={state.rollCount} className={`toast ${toastClass()}`} role="status" aria-live="polite">
          {state.message}
        </div>
      )}

      <div className="scoreboard-compact" role="list" aria-label="Player scores">
        {state.players.map((player, i) => {
          const isCurrent = i === state.currentPlayerIndex;
          const isBanked = state.bankedPlayers.includes(i);
          const canInlineBank = dangerZone && settings.bankAnyTurn && !isBanked && !isCurrent && !player.isBot;
          const statusText = isCurrent ? 'Current player' : isBanked ? 'Banked' : player.isBot ? 'Bot' : '';
          return (
            <div
              key={i}
              className={`sb-row ${isCurrent ? 'sb-current' : ''} ${isBanked ? 'sb-banked' : ''}`}
              role="listitem"
              aria-label={`${player.name}, ${player.totalScore} points${statusText ? `, ${statusText}` : ''}`}
            >
              <span className="sb-indicator" aria-hidden="true">
                {isBanked ? '✓' : player.isBot ? '🤖' : isCurrent ? '▶' : ''}
              </span>
              <span className="sb-name">{player.name}</span>
              {isBanked && <span className="sb-badge">BANKED</span>}
              {canInlineBank && (
                <button
                  className="sb-bank-btn"
                  onClick={() => dispatch({ type: 'BANK', playerIndex: i })}
                  aria-label={`Bank ${state.roundTotal} points for ${player.name}`}
                >
                  <span aria-hidden="true">💰 </span>Bank
                </button>
              )}
              <span className="sb-score" aria-hidden="true">{player.totalScore}</span>
            </div>
          );
        })}
      </div>

      <div className="keypad-section">
        {settings.needDice ? (
          <div className="dice-roller">
            {diceRoll && (
              <div className="dice-result" key={state.rollCount} aria-live="polite"
                aria-label={`Rolled ${diceRoll.die1} and ${diceRoll.die2}, total ${diceRoll.die1 + diceRoll.die2}`}
              >
                <span className="die-face">{DICE_FACES[diceRoll.die1 - 1]}</span>
                <span className="die-op">+</span>
                <span className="die-face">{DICE_FACES[diceRoll.die2 - 1]}</span>
                <span className="die-op">=</span>
                <span className="die-sum">{diceRoll.die1 + diceRoll.die2}</span>
              </div>
            )}
            <button className="btn-primary btn-roll" onClick={handleDiceRoll} disabled={isCurrentBot} aria-label="Roll dice">
              <span aria-hidden="true">🎲 </span>Roll
            </button>
            <div className="dice-hints" aria-live="polite">
              {dangerZone ? (
                <>
                  <span className="dice-hint dice-hint-danger">
                    <span aria-hidden="true">💀 </span>7 = Round over
                  </span>
                  {specialMode && state.chaosNumber && (
                    state.chaosType === 'double' ? (
                      <span className="dice-hint dice-hint-double">
                        <span aria-hidden="true">
                          {state.chaosMode ? '⚡ ' : state.horseMode && state.chaosType === 'double' ? '🐴 ' : '⚡ '}
                        </span>
                        {state.chaosNumber} = Doubles your total
                      </span>
                    ) : state.chaosType === 'bust' ? (
                      <span className="dice-hint dice-hint-bust">
                        <span aria-hidden="true">
                          {state.chaosMode ? '☠️ ' : '🐎 '}
                        </span>
                        {state.chaosNumber} = Round over
                      </span>
                    ) : state.chaosType === 'superDouble' ? (
                      <span className="dice-hint dice-hint-super">
                        <span aria-hidden="true">🏇 </span>Doubles = ×4 multiplier
                      </span>
                    ) : null
                  )}
                </>
              ) : (
                <span className="dice-hint dice-hint-safe">
                  <span aria-hidden="true">✨ </span>7 = +70 bonus points
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="keypad" role="group" aria-label={`Dice keypad${modeName ? `, ${modeName}` : ''}${dangerZone ? ', danger zone' : ', safe zone'}`}>
            {numbers.map((num) => {
              const isDisabled = dangerZone && (num === 2 || num === 12);
              const isSeven = num === 7;
              const isDangerSeven = dangerZone && isSeven;
              const isLuckySeven = !dangerZone && isSeven;
              const isSpecialNum = dangerZone && specialMode && num === state.chaosNumber;
              const isChaosDouble = isSpecialNum && state.chaosMode && state.chaosType === 'double';
              const isChaosBust = isSpecialNum && state.chaosMode && state.chaosType === 'bust';
              const isHorseDouble = isSpecialNum && state.horseMode && state.chaosType === 'double';
              const isHorseBust = isSpecialNum && state.horseMode && state.chaosType === 'bust';

              let cn = 'key';
              if (isDisabled) cn += ' key-disabled';
              if (isDangerSeven) cn += ' key-bust';
              if (isLuckySeven) cn += ' key-lucky';
              if (isChaosDouble) cn += ' key-chaos-double';
              if (isChaosBust) cn += ' key-chaos-bust';
              if (isHorseDouble) cn += ' key-horse-double';
              if (isHorseBust) cn += ' key-horse-bust';

              let content;
              if (isDangerSeven) {
                content = (
                  <span className="key-bust-content">
                    <span className="key-bust-icon" aria-hidden="true">💀</span>
                    <span className="key-bust-num">7</span>
                  </span>
                );
              } else if (isLuckySeven) {
                content = (
                  <span className="key-lucky-content">
                    <span>7</span>
                    <span className="key-lucky-label" aria-hidden="true">+70</span>
                  </span>
                );
              } else if (isChaosDouble) {
                content = (<span className="key-chaos-content"><span className="key-chaos-icon" aria-hidden="true">⚡</span><span className="key-chaos-num">{num}</span></span>);
              } else if (isChaosBust) {
                content = (<span className="key-chaos-content"><span className="key-chaos-icon" aria-hidden="true">☠️</span><span className="key-chaos-num">{num}</span></span>);
              } else if (isHorseDouble) {
                content = (<span className="key-chaos-content"><span className="key-chaos-icon" aria-hidden="true">🐴</span><span className="key-chaos-num">{num}</span></span>);
              } else if (isHorseBust) {
                content = (<span className="key-chaos-content"><span className="key-chaos-icon" aria-hidden="true">🐎</span><span className="key-chaos-num">{num}</span></span>);
              } else {
                content = num;
              }

              return (
                <button key={num} className={cn} disabled={isDisabled || isCurrentBot}
                  aria-label={keyAriaLabel(num, { isDangerSeven, isLuckySeven, isChaosDouble, isChaosBust, isHorseDouble, isHorseBust, isDisabled })}
                  onClick={() => dispatch({ type: 'ROLL', number: num, safeThreeRolls: settings.safeThreeRolls })}
                >{content}</button>
              );
            })}
          </div>
        )}

        {dangerZone && (
          <div className="action-row">
            {!settings.needDice && (
              <button
                className={`btn-action btn-doubles ${state.horseMode && state.chaosType === 'superDouble' ? 'btn-super-doubles' : ''}`}
                onClick={() => dispatch({ type: 'DOUBLES' })}
                disabled={isCurrentBot}
                aria-label={state.horseMode && state.chaosType === 'superDouble' ? 'YEEHAW, multiply total by 4' : 'Doubles, multiply total by 2'}
              >
                {state.horseMode && state.chaosType === 'superDouble'
                  ? <><span aria-hidden="true">🏇 </span>YEEHAW ×4</>
                  : <><span aria-hidden="true">🎯 </span>Doubles ×2</>}
              </button>
            )}
            <button
              className="btn-action btn-bank"
              onClick={() => dispatch({ type: 'BANK' })}
              disabled={isCurrentBot}
              aria-label={`Bank ${state.roundTotal} points`}
            >
              <span aria-hidden="true">💰 </span>Bank {state.roundTotal}
            </button>
          </div>
        )}

        {canPhone && (
          <button
            className="btn-phone-friend"
            onClick={() => {
              setPhoneAdvice(phoneAFriendAnalysis(state, settings));
              dispatch({ type: 'PHONE_A_FRIEND' });
            }}
            aria-label="Phone a friend for advice"
          >
            <span aria-hidden="true">📞 </span>Phone a Friend
          </button>
        )}
      </div>

      {phoneAdvice && (
        <div className="phone-overlay" role="dialog" aria-label="Phone a Friend advice">
          <div className="phone-card">
            <h3 className="phone-title">
              <span aria-hidden="true">📞 </span>Your Friend Says...
            </h3>
            <div className="phone-body">
              {phoneAdvice.split('\n').map((line, i) => (
                <p key={i} className={
                  line.startsWith('✅') ? 'phone-verdict phone-bank' :
                  line.startsWith('🔥') ? 'phone-verdict phone-roll' :
                  line === '' ? 'phone-spacer' : 'phone-line'
                }>{line}</p>
              ))}
            </div>
            <button
              className="btn-primary phone-dismiss"
              onClick={() => setPhoneAdvice(null)}
            >
              Got it!
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

// ── Floating Emojis (reusable, decorative) ────────────────────

function FloatingEmojis({ emojis, count = 14 }) {
  const items = Array.from({ length: count }, (_, i) => {
    const emoji = emojis[i % emojis.length];
    const left = ((i * 17 + 5) % 90) + 2;
    const delay = (i * 1.3) % 7;
    const duration = 6 + (i % 5) * 1.5;
    const size = 20 + (i % 4) * 6;
    const drift = i % 2 === 0 ? 30 + (i % 3) * 15 : -(30 + (i % 3) * 15);
    return (
      <span key={i} className="floating-die" style={{
        left: `${left}%`, fontSize: `${size}px`,
        animationDelay: `${delay}s`, animationDuration: `${duration}s`,
        '--drift': `${drift}px`,
      }}>{emoji}</span>
    );
  });
  return <div className="floating-dice-container" aria-hidden="true">{items}</div>;
}

// ── Round End Screen ──────────────────────────────────────────

function RoundEndScreen({ state, dispatch }) {
  const isBust = state.bustPlayer !== null;
  const isLastRound = state.currentRound >= state.totalRounds;
  const hasPenalty = state.penalty !== null;
  const allBots = state.players.every(p => p.isBot);

  useEffect(() => {
    if (!allBots) return;
    const timer = setTimeout(() => dispatch({ type: 'NEXT_ROUND' }), 1500);
    return () => clearTimeout(timer);
  }, [allBots, dispatch]);

  const sorted = [...state.players]
    .map((p, i) => ({ ...p, idx: i }))
    .sort((a, b) => b.totalScore - a.totalScore);

  function bustIcon() {
    if (state.message.includes('Cowboy down')) return '🐎';
    if (state.message.includes('CHAOS')) return '☠️';
    return '💥';
  }

  function bustTitle() {
    if (state.message.includes('Cowboy down')) return 'COWBOY DOWN!';
    if (state.message.includes('CHAOS')) return 'CHAOS BUST!';
    return 'BUST!';
  }

  const isCowboyDown = isBust && state.message.includes('Cowboy down');

  return (
    <main className="screen round-end-screen" aria-label="Round results">
      {isCowboyDown && <EmojiRain emojis={['🤠', '🐎']} count={24} flipIndices={[1]} />}
      {hasPenalty && <FloatingEmojis emojis={['😢', '😭', '💔', '😿', '😞', '😥']} count={12} />}

      <div className={`end-banner ${isBust ? 'banner-bust' : 'banner-success'}`} role="alert">
        {isBust ? (
          <>
            <span className="end-icon" aria-hidden="true">{bustIcon()}</span>
            <h2>{bustTitle()}</h2>
            <p>{state.message}</p>
            <p className="end-sub">Round total wiped to 0</p>
          </>
        ) : (
          <>
            <span className="end-icon" aria-hidden="true">💰</span>
            <h2>All Banked!</h2>
            <p>Everyone played it safe this round.</p>
          </>
        )}
      </div>

      {hasPenalty && (
        <div className="penalty-card" role="alert" aria-label="Penalty applied">
          <h3 className="penalty-title">
            <span aria-hidden="true">⚠️ </span>PENALTY
          </h3>
          <p className="penalty-player">
            {state.players[state.penalty.playerIndex].name} loses {state.penalty.amount} pts!
          </p>
          {state.penalty.reasons.map((r, i) => (
            <p key={i} className="penalty-reason">{r}</p>
          ))}
        </div>
      )}

      <section className="card" aria-label="Standings">
        <h3 className="card-title">
          Standings after Round {state.currentRound}
        </h3>
        <div role="list">
          {sorted.map((player, rank) => (
            <div key={player.idx} className="standing-row" role="listitem"
              aria-label={`Rank ${rank + 1}, ${player.name}, ${player.totalScore} points${state.bankedPlayers.includes(player.idx) ? ', banked' : ''}`}
            >
              <span className="standing-rank" aria-hidden="true">#{rank + 1}</span>
              <span className="standing-name">{player.name}</span>
              <span className="standing-banked" aria-hidden="true">
                {state.bankedPlayers.includes(player.idx) ? '💰' : ''}
              </span>
              <span className="standing-score" aria-hidden="true">{player.totalScore}</span>
            </div>
          ))}
        </div>
      </section>

      <button
        className="btn-primary"
        onClick={() => dispatch({ type: 'NEXT_ROUND' })}
      >
        {isLastRound ? 'View Final Results' : 'Next Round'}
      </button>
    </main>
  );
}

// ── Leaderboard Screen ────────────────────────────────────────

function LeaderboardScreen({ onBack }) {
  const [selectedRounds, setSelectedRounds] = useState(10);
  const lb = loadLeaderboard(selectedRounds);
  const medals = ['🥇', '🥈', '🥉'];

  return (
    <main className="screen leaderboard-screen" aria-label="Top 10 Leaderboard">
      <div className="lb-header">
        <button className="btn-back" onClick={onBack}>
          <span aria-hidden="true">← </span>Back
        </button>
        <h2>Top 10 Leaderboard</h2>
      </div>

      <div className="lb-tabs" role="tablist" aria-label="Leaderboard by round count">
        {ROUND_OPTIONS.map((r) => (
          <button
            key={r}
            className={`lb-tab ${selectedRounds === r ? 'lb-tab-active' : ''}`}
            role="tab"
            aria-selected={selectedRounds === r}
            onClick={() => setSelectedRounds(r)}
          >
            {r} Rounds
          </button>
        ))}
      </div>

      {lb.length === 0 ? (
        <div className="lb-empty">
          <span className="lb-empty-icon" aria-hidden="true">🎲</span>
          <p>No scores yet!</p>
          <p className="lb-empty-sub">Play a {selectedRounds}-round game to get on the board.</p>
        </div>
      ) : (
        <section className="card lb-card" role="tabpanel" aria-label={`${selectedRounds}-round leaderboard`}>
          <div role="list">
            {lb.map((entry, i) => (
              <div key={i} className={`lb-row ${i === 0 ? 'lb-row-first' : ''}`} role="listitem"
                aria-label={`Rank ${i + 1}, ${entry.name}, ${entry.score} points, ${entry.date}`}
              >
                <span className="lb-pos" aria-hidden="true">
                  {i < 3 ? medals[i] : `#${i + 1}`}
                </span>
                <span className="lb-name">
                  {entry.isBot && <span aria-hidden="true">🤖 </span>}
                  {entry.name}
                </span>
                <span className="lb-mode" aria-label={entry.mode === 'chaos' ? 'Chaos mode' : entry.mode === 'horse' ? 'Horse mode' : 'Standard mode'}>
                  {entry.mode === 'chaos' ? '😈' : entry.mode === 'horse' ? '🐴' : '🎲'}
                </span>
                <span className="lb-date" aria-hidden="true">{entry.date}</span>
                <span className="lb-score" aria-hidden="true">{entry.score}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

// ── How to Play / Settings Screen ─────────────────────────────

function SettingsScreen({ settings, onUpdate, onBack }) {
  return (
    <main className="screen settings-screen" aria-label="How to Play and Settings">
      <div className="lb-header">
        <button className="btn-back" onClick={onBack}>
          <span aria-hidden="true">← </span>Back
        </button>
        <h2>How to Play</h2>
      </div>

      <section className="card rules-card" aria-label="Basic rules">
        <h3 className="rules-heading"><span aria-hidden="true">🎲 </span>The Basics</h3>
        <ul className="rules-list">
          <li>2–20 players take turns rolling two dice and entering the sum (2–12).</li>
          <li>Choose 10, 15, or 20 rounds at the start — locked for the whole game.</li>
          <li>Every round starts with a Round Total of 0. Players share this total.</li>
          <li>The starting player rotates each round.</li>
        </ul>
      </section>

      <section className="card rules-card" aria-label="Safe zone rules">
        <h3 className="rules-heading"><span aria-hidden="true">✅ </span>Safe Zone</h3>
        <ul className="rules-list">
          <li>Any number you roll adds its face value to the Round Total.</li>
          <li>Rolling a <strong>7 = +70 points</strong> bonus!</li>
          <li>No one can bust during the Safe Zone.</li>
          <li><strong>First 3 Rolls Are Safe (ON)</strong> — the first 3 rolls of each round are safe regardless of player count.</li>
          <li><strong>First 3 Rolls Are Safe (OFF)</strong> — each player gets exactly 1 safe roll before the Danger Zone begins. With 2 players that's 2 safe rolls; with 5 players, 5 safe rolls.</li>
        </ul>
      </section>

      <section className="card rules-card" aria-label="Danger zone rules">
        <h3 className="rules-heading"><span aria-hidden="true">⚠️ </span>Danger Zone</h3>
        <ul className="rules-list">
          <li>Rolling a <strong>7 = BUST!</strong> The Round Total is wiped to 0 and the round ends. Everyone who hasn't banked loses out.</li>
          <li>Numbers <strong>2 and 12</strong> are disabled and can't be selected.</li>
          <li><strong>Doubles button</strong> — if you rolled doubles, press this to double the Round Total (×2).</li>
          <li><strong>Bank button</strong> — lock in the current Round Total as your personal score and sit out the rest of the round. Banked points are safe forever.</li>
          <li>A round ends when someone rolls a 7 or all players have banked.</li>
        </ul>
      </section>

      <section className="card rules-card" aria-label="Chaos mode rules">
        <h3 className="rules-heading"><span aria-hidden="true">😈 </span>Chaos Mode</h3>
        <ul className="rules-list">
          <li>After the safe zone each round, a <strong>random number (3–11, not 7)</strong> is chosen and given a special effect.</li>
          <li><strong>60% chance — Chaos Double</strong> — rolling that number doubles the Round Total.</li>
          <li><strong>40% chance — Chaos Bust</strong> — rolling that number wipes the Round Total, just like a 7.</li>
          <li>The special number is highlighted on the keypad so you can see which it is.</li>
          <li>A new random number and effect is picked each round.</li>
        </ul>
      </section>

      <section className="card rules-card" aria-label="Horse mode rules">
        <h3 className="rules-heading">🇰🇿🐴🇰🇬 Mode</h3>
        <ul className="rules-list">
          <li>Works like Chaos Mode but with cowboy flair and extra twists.</li>
          <li><strong>60% — Giddy up!</strong> — the special number doubles the Round Total (×2).</li>
          <li><strong>30% — Cowboy down!</strong> — the special number busts the Round Total.</li>
          <li><strong>10% — YEEHAW!</strong> — no special number on the keypad. Instead the Doubles button becomes <strong>YEEHAW ×4</strong>.</li>
          <li>Each roll in the Danger Zone has a <strong>25% chance</strong> of moving the special number to a different spot — stay alert!</li>
        </ul>
        <h3 className="rules-heading" style={{ marginTop: 12 }}><span aria-hidden="true">📉 </span>Penalties (this mode only)</h3>
        <ul className="rules-list">
          <li><strong>2 busts in a row</strong> — lose the greater of 50 pts or 5% of your score.</li>
          <li><strong>3+ busts in a row</strong> — lose the greater of 100 pts or 10% of your score.</li>
          <li><strong>4+ busts in the game</strong> — additional penalty each time of the greater of 50 pts or 5% of your score.</li>
          <li>Your score can't drop below 0.</li>
        </ul>
      </section>

      <section className="card rules-card" aria-label="Scoring rules">
        <h3 className="rules-heading"><span aria-hidden="true">🏆 </span>Scoring</h3>
        <ul className="rules-list">
          <li>Only banked points count. If the round ends by bust before you bank, you get nothing for that round.</li>
          <li>After the final round, the player with the highest total score wins.</li>
          <li>Top scores are saved to the Top 10 Leaderboard.</li>
        </ul>
      </section>

      <section className="card" aria-label="Game settings">
        <h3 className="rules-heading"><span aria-hidden="true">⚙️ </span>Settings</h3>
        <div className="setting-row">
          <div className="setting-info">
            <span className="setting-label" id="setting-bank-label">Bank on Any Turn</span>
            <span className="setting-desc" id="setting-bank-desc">
              Any active player can bank during anyone's turn after the 3rd roll
            </span>
          </div>
          <button
            className={`toggle ${settings.bankAnyTurn ? 'toggle-on' : ''}`}
            onClick={() => onUpdate({ ...settings, bankAnyTurn: !settings.bankAnyTurn })}
            role="switch"
            aria-checked={settings.bankAnyTurn}
            aria-labelledby="setting-bank-label"
            aria-describedby="setting-bank-desc"
          >
            <span className="toggle-knob" />
          </button>
        </div>
        <div className="setting-divider" role="separator" />
        <div className="setting-row">
          <div className="setting-info">
            <span className="setting-label" id="setting-safe-label">First 3 Rolls Are Safe</span>
            <span className="setting-desc" id="setting-safe-desc">
              {settings.safeThreeRolls
                ? 'First 3 rolls are always safe'
                : 'Each player gets 1 safe roll before the Danger Zone'}
            </span>
          </div>
          <button
            className={`toggle ${settings.safeThreeRolls ? 'toggle-on' : ''}`}
            onClick={() => onUpdate({ ...settings, safeThreeRolls: !settings.safeThreeRolls })}
            role="switch"
            aria-checked={settings.safeThreeRolls}
            aria-labelledby="setting-safe-label"
            aria-describedby="setting-safe-desc"
          >
            <span className="toggle-knob" />
          </button>
        </div>
        <div className="setting-divider" role="separator" />
        <div className="setting-row">
          <div className="setting-info">
            <span className="setting-label" id="setting-dice-label">
              <span aria-hidden="true">🎲 </span>Need Dice?
            </span>
            <span className="setting-desc" id="setting-dice-desc">
              {settings.needDice
                ? 'Roll virtual dice — just tap Roll'
                : 'Roll your own and enter the results'}
            </span>
          </div>
          <button
            className={`toggle ${settings.needDice ? 'toggle-on' : ''}`}
            onClick={() => onUpdate({ ...settings, needDice: !settings.needDice })}
            role="switch"
            aria-checked={settings.needDice}
            aria-labelledby="setting-dice-label"
            aria-describedby="setting-dice-desc"
          >
            <span className="toggle-knob" />
          </button>
        </div>
      </section>
    </main>
  );
}

// ── Game Over Screen ──────────────────────────────────────────

function GameOverScreen({ state, dispatch }) {
  const saved = useRef(false);
  useEffect(() => {
    if (!saved.current) {
      const mode = state.chaosMode ? 'chaos' : state.horseMode ? 'horse' : 'standard';
      updateLeaderboard(state.players, state.totalRounds, mode);
      saved.current = true;
    }
  }, [state.players, state.totalRounds]);

  const sorted = [...state.players].sort(
    (a, b) => b.totalScore - a.totalScore
  );
  const winner = sorted[0];
  const topScore = sorted[0].totalScore;
  const winnerCount = sorted.filter((p) => p.totalScore === topScore).length;
  const isTie = winnerCount > 1;

  const medals = ['🥇', '🥈', '🥉'];

  return (
    <main className="screen gameover-screen" aria-label="Game over">
      <FloatingEmojis emojis={['⚀', '⚁', '⚂', '⚃', '⚄', '⚅']} />

      <div className="winner-section" role="alert">
        <span className="trophy-icon" aria-hidden="true">🏆</span>
        <h2>Game Over!</h2>
        <p className="winner-name">
          {isTie ? "It's a Tie!" : `${winner.name} Wins!`}
        </p>
        <p className="winner-score">{topScore} pts</p>
      </div>

      <section className="card leaderboard-card" aria-label="Final leaderboard">
        <h3 className="card-title">Final Leaderboard</h3>
        <div role="list">
          {sorted.map((player, i) => {
            const isWinner = player.totalScore === topScore;
            return (
              <div
                key={i}
                className={`ranking-row ${isWinner ? 'ranking-winner' : ''}`}
                role="listitem"
                aria-label={`Rank ${i + 1}, ${player.name}, ${player.totalScore} points${isWinner ? ', winner' : ''}`}
              >
                <span className="ranking-pos" aria-hidden="true">
                  {i < 3 ? medals[i] : `#${i + 1}`}
                </span>
                <span className="ranking-name">
                  {isWinner && <span className="winner-crown" aria-hidden="true">👑 </span>}
                  {player.name}
                </span>
                <span className="ranking-score" aria-hidden="true">{player.totalScore}</span>
              </div>
            );
          })}
        </div>
      </section>

      <div className="gameover-buttons">
        <button
          className="btn-primary btn-new-game"
          onClick={() => dispatch({ type: 'RESET' })}
        >
          New Game
        </button>
        <button
          className="btn-primary btn-rematch"
          onClick={() => dispatch({ type: 'REMATCH' })}
        >
          Rematch
        </button>
      </div>
    </main>
  );
}

// ── App ───────────────────────────────────────────────────────

export default function App() {
  const [state, dispatch] = useReducer(gameReducer, INITIAL_STATE);
  const [overlay, setOverlay] = useState(null);
  const [settings, setSettings] = useState({ bankAnyTurn: true, safeThreeRolls: true, needDice: false });

  if (overlay === 'leaderboard') {
    return <LeaderboardScreen onBack={() => setOverlay(null)} />;
  }

  if (overlay === 'settings') {
    return (
      <SettingsScreen
        settings={settings}
        onUpdate={setSettings}
        onBack={() => setOverlay(null)}
      />
    );
  }

  switch (state.phase) {
    case 'setup':
      return (
        <SetupScreen
          state={state}
          dispatch={dispatch}
          settings={settings}
          onUpdateSettings={setSettings}
          onShowLeaderboard={() => setOverlay('leaderboard')}
          onShowSettings={() => setOverlay('settings')}
        />
      );
    case 'playing':
      return <GameScreen state={state} dispatch={dispatch} settings={settings} />;
    case 'roundEnd':
      return <RoundEndScreen state={state} dispatch={dispatch} />;
    case 'gameOver':
      return <GameOverScreen state={state} dispatch={dispatch} />;
    default:
      return null;
  }
}
