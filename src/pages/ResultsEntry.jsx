import { useState, useEffect, useRef } from 'react';
import { doc, setDoc, getDocs, deleteDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase/config.js';
import { SCHEDULE } from '../data/schedule2026.js';
import { TEAMS } from '../data/teams.js';
import { useResults, useSeasonConfig } from '../hooks/useFirestore.js';
import { TIE } from '../engine/statsEngine.js';
import { isLocked, isWeekLocked, weekLockMode, PRESEASON_LOCK, WEEK_LOCKS } from '../data/weekLocks.js';
import { useCurrentWeek } from '../hooks/useCurrentWeek.js';
import { useIsAdmin } from '../hooks/useIsAdmin.js';
import WeekNav from '../components/WeekNav.jsx';
import TeamLogo from '../components/TeamLogo.jsx';

// Division groupings for the O/U editor
const DIVISIONS = [
  { conf: 'AFC', div: 'East',  teams: ['BUF', 'MIA', 'NE',  'NYJ'] },
  { conf: 'AFC', div: 'North', teams: ['BAL', 'CIN', 'CLE', 'PIT'] },
  { conf: 'AFC', div: 'South', teams: ['HOU', 'IND', 'JAX', 'TEN'] },
  { conf: 'AFC', div: 'West',  teams: ['DEN', 'KC',  'LV',  'LAC'] },
  { conf: 'NFC', div: 'East',  teams: ['DAL', 'NYG', 'PHI', 'WAS'] },
  { conf: 'NFC', div: 'North', teams: ['CHI', 'DET', 'GB',  'MIN'] },
  { conf: 'NFC', div: 'South', teams: ['ATL', 'CAR', 'NO',  'TB']  },
  { conf: 'NFC', div: 'West',  teams: ['ARI', 'LAR', 'SF',  'SEA'] },
];

export default function ResultsEntry() {
  const isAdmin                   = useIsAdmin();
  const currentWeek               = useCurrentWeek();
  const { results, loading: resultsLoading } = useResults();
  const { config,  loading: configLoading  } = useSeasonConfig();

  const [week,          setWeek]          = useState(currentWeek);
  const [localResults,  setLocalResults]  = useState({});
  const [localOuLines,  setLocalOuLines]  = useState({});
  const [saveStatus,    setSaveStatus]    = useState('idle'); // 'idle'|'saving'|'saved'|'error'
  const [ouSaveStatus,  setOuSaveStatus]  = useState('idle');
  const [resetConfirm,  setResetConfirm]  = useState(false);
  const [resetting,     setResetting]     = useState(false);
  const [lockWeek,      setLockWeek]      = useState(currentWeek); // week selected in the lock grid

  const resultsInit = useRef(false);
  const ouInit      = useRef(false);

  // Initialise local state from Firestore exactly once each
  useEffect(() => {
    if (!resultsLoading && !resultsInit.current) {
      resultsInit.current = true;
      setLocalResults(results?.games ?? {});
    }
  }, [resultsLoading, results]);

  useEffect(() => {
    if (!configLoading && !ouInit.current) {
      ouInit.current = true;
      setLocalOuLines(config?.ouLines ?? {});
    }
  }, [configLoading, config]);

  // ── Helpers ──────────────────────────────────────────────────────────────

  function toggleWinner(gameId, teamId) {
    setLocalResults(prev => {
      const next = { ...prev };
      if (next[gameId] === teamId) delete next[gameId]; // deselect
      else next[gameId] = teamId;
      return next;
    });
    setSaveStatus('idle');
  }

  async function saveResults() {
    setSaveStatus('saving');
    try {
      // Build a clean copy — filters out any null/undefined entries that
      // Firestore would reject, and avoids passing the live state reference.
      const games = Object.fromEntries(
        Object.entries(localResults).filter(([, v]) => v != null)
      );
      console.log('[Results] writing to Firestore:', games);
      await setDoc(doc(db, 'results', '2026'), {
        games,
        lastUpdated: serverTimestamp(),
      });
      setSaveStatus('saved');
    } catch (e) {
      console.error('[Results] Firestore write failed:', e);
      setSaveStatus('error');
    }
  }

  async function saveOuLines() {
    setOuSaveStatus('saving');
    try {
      await setDoc(doc(db, 'season', '2026'), {
        ouLines: localOuLines,
      }, { merge: true });
      setOuSaveStatus('saved');
    } catch {
      setOuSaveStatus('error');
    }
  }

  async function setPreseasonLock(value) {
    await setDoc(doc(db, 'season', '2026'), { preseasonLock: value }, { merge: true });
  }

  async function toggleBracketLock() {
    const current = config?.bracketLocked ?? false;
    await setDoc(doc(db, 'season', '2026'), { bracketLocked: !current }, { merge: true });
  }

  async function toggleBracketHidden() {
    const current = config?.bracketHidden ?? true;
    await setDoc(doc(db, 'season', '2026'), { bracketHidden: !current }, { merge: true });
  }

  // value: 'auto' | 'open' | 'locked' — merge only touches this week's key.
  async function setWeekLock(w, value) {
    await setDoc(doc(db, 'season', '2026'), {
      weekLocks: { [w]: value },
    }, { merge: true });
  }

  async function handleReset() {
    setResetting(true);
    try {
      // Full season wipe: every pick, all game results, season config, and both
      // player records. Deleted generically so stray docs go too.
      for (const name of ['picks', 'results', 'season', 'players']) {
        const snap = await getDocs(collection(db, name));
        await Promise.all(snap.docs.map(d => deleteDoc(doc(db, name, d.id))));
      }
      // Drop this device's identity and reload — the app returns to the name
      // setup screen, which re-creates the player record on the same auth UID.
      localStorage.removeItem('nfl_player_id');
      localStorage.removeItem('nfl_player_name');
      window.location.reload();
    } catch {
      // leave dialog open so user can retry
      setResetting(false);
    }
  }

  // ── Derived ───────────────────────────────────────────────────────────────

  const weekGames     = SCHEDULE.filter(g => g.week === week);
  const weekResultsCount = weekGames.filter(g => localResults[g.gameId]).length;

  const preseasonMode = config?.preseasonLock ?? (config?.locked ? 'locked' : 'auto');
  const preseasonDeadlinePassed = isLocked('preseason');
  const preseasonDeadlineStr = new Date(PRESEASON_LOCK).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });

  const lockWeekMode = weekLockMode(config, lockWeek);
  const lockWeekKickoffPassed = isLocked(lockWeek);
  const lockWeekKickoffStr = WEEK_LOCKS[lockWeek]
    ? new Date(WEEK_LOCKS[lockWeek]).toLocaleString('en-US', {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      })
    : null;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="page">
      <h1>Results Entry</h1>

      {/* ── Section 1: Game Results ── */}
      <section className="results-section">
        <h2>Game Results</h2>

        <WeekNav week={week} onChange={setWeek} />

        <div className="results-toolbar">
          <span className="text-muted" style={{ fontSize: 13 }}>
            {weekResultsCount} / {weekGames.length} entered for Week {week}
          </span>
          {isAdmin && (
            <div className="results-toolbar__actions">
              {saveStatus === 'saving' && <span className="picksheet-autosave">Saving…</span>}
              {saveStatus === 'saved'  && <span className="picksheet-autosave picksheet-autosave--ok">Saved ✓</span>}
              {saveStatus === 'error'  && <span className="picksheet-autosave picksheet-autosave--err">Error</span>}
              <button
                className="btn btn--primary btn--sm"
                onClick={saveResults}
                disabled={saveStatus === 'saving'}
              >
                Save Results
              </button>
            </div>
          )}
        </div>

        {weekGames.length === 0 ? (
          <p className="placeholder-note">No games scheduled for Week {week} yet.</p>
        ) : (
          <div className="result-games-list">
            {weekGames.map(game => {
              const winner = localResults[game.gameId];
              const away   = TEAMS[game.awayTeam];
              const home   = TEAMS[game.homeTeam];
              return (
                <div key={game.gameId} className="result-game">
                  <button
                    className={`result-team-btn${winner === game.awayTeam ? ' result-team-btn--selected' : ''}`}
                    onClick={() => toggleWinner(game.gameId, game.awayTeam)}
                    disabled={!isAdmin}
                  >
                    <TeamLogo teamId={game.awayTeam} size={24} />
                    <span className="result-team-btn__abbr">{away?.abbr ?? game.awayTeam}</span>
                    <span className="result-team-btn__name">{away?.name ?? game.awayTeam}</span>
                  </button>
                  <button
                    className={`result-tie-btn${winner === TIE ? ' result-tie-btn--selected' : ''}`}
                    onClick={() => toggleWinner(game.gameId, TIE)}
                    disabled={!isAdmin}
                    title="Game ended in a tie"
                  >
                    Tie
                  </button>
                  <button
                    className={`result-team-btn${winner === game.homeTeam ? ' result-team-btn--selected' : ''}`}
                    onClick={() => toggleWinner(game.gameId, game.homeTeam)}
                    disabled={!isAdmin}
                  >
                    <TeamLogo teamId={game.homeTeam} size={24} />
                    <span className="result-team-btn__abbr">{home?.abbr ?? game.homeTeam}</span>
                    <span className="result-team-btn__name">{home?.name ?? game.homeTeam}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Section 2: O/U Lines (visible to all, editable by admin only) ── */}
      <section className="results-section">
        <h2>Over/Under Lines</h2>

        <div className="ou-editor">
          {DIVISIONS.map(({ conf, div, teams }) => (
            <div key={`${conf}-${div}`} className="ou-division">
              <div className="ou-division__title">{conf} {div}</div>
              {teams.map(teamId => (
                <div key={teamId} className="ou-team-row">
                  <span className="ou-team-row__abbr">{TEAMS[teamId]?.abbr ?? teamId}</span>
                  <input
                    className="ou-team-row__input"
                    type="number"
                    step="0.5"
                    min="0"
                    max="17"
                    placeholder="—"
                    value={localOuLines[teamId] ?? ''}
                    disabled={!isAdmin}
                    onChange={e => {
                      const val = e.target.value === '' ? null : parseFloat(e.target.value);
                      setLocalOuLines(prev => ({ ...prev, [teamId]: val }));
                      setOuSaveStatus('idle');
                    }}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>

        {isAdmin && (
          <div className="results-toolbar" style={{ marginTop: 'var(--space-md)' }}>
            <div />
            <div className="results-toolbar__actions">
              {ouSaveStatus === 'saving' && <span className="picksheet-autosave">Saving…</span>}
              {ouSaveStatus === 'saved'  && <span className="picksheet-autosave picksheet-autosave--ok">Saved ✓</span>}
              {ouSaveStatus === 'error'  && <span className="picksheet-autosave picksheet-autosave--err">Error</span>}
              <button
                className="btn btn--primary btn--sm"
                onClick={saveOuLines}
                disabled={ouSaveStatus === 'saving'}
              >
                Save O/U Lines
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ── Section 3: Admin Controls (admin only) ── */}
      {isAdmin && <section className="results-section">
        <h2>Admin Controls</h2>

        <div className="admin-section">
          {/* Lock Controls */}
          <div className="admin-group">
            <h3>Lock Controls</h3>

            <div className="lock-toggle-row lock-toggle-row--stack">
              <span>Pre-Season Picks</span>
              <div className="lock-mode">
                {[['auto', 'Auto'], ['open', 'Open'], ['locked', 'Locked']].map(([v, label]) => (
                  <button
                    key={v}
                    className={`btn btn--sm ${preseasonMode === v ? 'btn--primary' : 'btn--ghost'}`}
                    onClick={() => setPreseasonLock(v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="lock-hint text-muted">
                {preseasonMode === 'auto'
                  ? `Auto — follows the ${preseasonDeadlineStr} deadline${preseasonDeadlinePassed ? '; now passed, so picks are LOCKED' : ''}.`
                  : preseasonMode === 'open'
                    ? 'Open — both players can edit picks anytime; deadline and individual "Submit & Lock" are ignored.'
                    : 'Locked — picking is shut for both players right now.'}
              </p>
            </div>

            <div className="lock-toggle-row lock-toggle-row--stack">
              <span>Weekly Picks — Week {lockWeek}</span>
              <div className="lock-mode">
                {[['auto', 'Auto'], ['open', 'Open'], ['locked', 'Locked']].map(([v, label]) => (
                  <button
                    key={v}
                    className={`btn btn--sm ${lockWeekMode === v ? 'btn--primary' : 'btn--ghost'}`}
                    onClick={() => setWeekLock(lockWeek, v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="lock-hint text-muted">
                {lockWeekMode === 'auto'
                  ? `Auto — locks at Week ${lockWeek} kickoff${lockWeekKickoffStr ? ` (${lockWeekKickoffStr})` : ''}${lockWeekKickoffPassed ? '; now passed, so picks are LOCKED' : ''}.`
                  : lockWeekMode === 'open'
                    ? `Open — both players can edit Week ${lockWeek} picks anytime, even after kickoff.`
                    : `Locked — Week ${lockWeek} picking is shut for both players right now.`}
              </p>
            </div>

            <div className="lock-grid">
              {Array.from({ length: 18 }, (_, i) => i + 1).map(w => {
                const weekLocked = isWeekLocked(config, w);
                const mode       = weekLockMode(config, w);
                return (
                  <div key={w} className="lock-week">
                    <span className={`lock-week__label${w === lockWeek ? ' lock-week__label--selected' : ''}`}>
                      Wk {w}
                    </span>
                    <button
                      className={[
                        'lock-week__btn',
                        weekLocked ? 'lock-week__btn--locked' : 'lock-week__btn--open',
                        mode !== 'auto' && 'lock-week__btn--manual',
                        w === lockWeek && 'lock-week__btn--selected',
                      ].filter(Boolean).join(' ')}
                      onClick={() => setLockWeek(w)}
                      title={`Week ${w}: ${weekLocked ? 'locked' : 'open'} (${mode}) — click to change`}
                    >
                      {weekLocked ? 'LOCK' : 'OPEN'}
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="lock-hint text-muted">
              Click a week to change its lock. Dashed border = admin override (Open/Locked) instead of Auto.
            </p>
          </div>

          {/* Bracket Controls */}
          <div className="admin-group">
            <h3>Bracket Controls</h3>

            <div className="lock-toggle-row">
              <span>Opponent&apos;s Bracket</span>
              <button
                className={`btn btn--sm ${config?.bracketHidden ?? true ? 'btn--ghost' : 'btn--danger'}`}
                onClick={toggleBracketHidden}
              >
                {config?.bracketHidden ?? true ? 'HIDDEN — click to reveal' : 'VISIBLE — click to hide'}
              </button>
            </div>

            <div className="lock-toggle-row">
              <span>Bracket Picks</span>
              <button
                className={`btn btn--sm ${config?.bracketLocked ? 'btn--danger' : 'btn--ghost'}`}
                onClick={toggleBracketLock}
              >
                {config?.bracketLocked ? 'LOCKED — click to unlock' : 'OPEN — click to lock'}
              </button>
            </div>
          </div>

          {/* Danger Zone */}
          <div className="admin-group admin-group--danger">
            <h3>Danger Zone</h3>
            {resetConfirm ? (
              <div className="confirm-dialog">
                <p>
                  This wipes the <strong>entire season</strong> from Firestore — all pre-season,
                  weekly, and bracket picks, every game result, all O/U lines and locks, and both
                  player records. You and your friend will each re-enter your name on next visit.
                  This cannot be undone.
                </p>
                <div className="confirm-dialog__actions">
                  <button
                    className="btn btn--danger"
                    onClick={handleReset}
                    disabled={resetting}
                  >
                    {resetting ? 'Wiping…' : 'Yes, wipe the entire season'}
                  </button>
                  <button
                    className="btn btn--ghost btn--sm"
                    onClick={() => setResetConfirm(false)}
                    disabled={resetting}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn btn--danger" onClick={() => setResetConfirm(true)}>
                Reset Entire Season
              </button>
            )}
          </div>
        </div>
      </section>}
    </div>
  );
}
