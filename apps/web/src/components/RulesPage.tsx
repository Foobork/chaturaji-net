import React from 'react';

export const RulesPage: React.FC = () => {
  return (
    <div className="rules-page">
      <div className="card">
        <h2>Chaturaji Rules</h2>
        <p className="muted" style={{ margin: 0 }}>
          chaturaji net uses the standard four-player <strong>Chaturaji</strong> ruleset on an
          8×8 board. Highest total score wins — even if your King was eliminated earlier.
        </p>
      </div>

      <div className="card">
        <h3>1. Players, Board &amp; Turn Order</h3>
        <ul className="rules-list">
          <li>
            <strong>4 Players:</strong>{' '}
            <span className="seat-chip r">Red</span> →{' '}
            <span className="seat-chip b">Blue</span> →{' '}
            <span className="seat-chip y">Yellow</span> →{' '}
            <span className="seat-chip g">Green</span>{' '}
            (clockwise around the board, skipping eliminated players).
          </li>
          <li>
            <strong>Starting Corners &amp; Pawn Directions:</strong>
            <ul>
              <li><strong style={{ color: '#f87171' }}>Red (South-West):</strong> pawns move <strong>North</strong> (toward rank 8).</li>
              <li><strong style={{ color: '#60a5fa' }}>Blue (North-West):</strong> pawns move <strong>East</strong> (toward file h).</li>
              <li><strong style={{ color: '#facc15' }}>Yellow (North-East):</strong> pawns move <strong>South</strong> (toward rank 1).</li>
              <li><strong style={{ color: '#4ade80' }}>Green (South-East):</strong> pawns move <strong>West</strong> (toward file a).</li>
            </ul>
          </li>
          <li>
            In rated online games, the 4 players are randomly shuffled into colors when the game starts.
          </li>
        </ul>
      </div>

      <div className="card">
        <h3>2. Piece Movement &amp; Promotion</h3>
        <ul className="rules-list">
          <li><strong>King (K):</strong> 1 square in any direction. No castling.</li>
          <li><strong>Boat / Rook (R):</strong> Slides any distance orthogonally (like a chess Rook).</li>
          <li><strong>Bishop (B):</strong> Slides any distance diagonally.</li>
          <li><strong>Knight (N):</strong> Standard L-shape jump.</li>
          <li>
            <strong>Pawn (P):</strong> Moves 1 square forward in its army&apos;s direction (no initial
            double-step, no en passant) and captures 1 square diagonally forward.
          </li>
          <li>
            <strong>Auto-Promotion:</strong> A pawn reaching the opposite board edge automatically
            promotes to a <strong>Boat / Rook (R)</strong>.
          </li>
          <li>
            <strong>No Check Legality Restriction:</strong> Kings may move into or stay in check,
            and are captured like any other piece.
          </li>
        </ul>
      </div>

      <div className="card">
        <h3>3. Captures, Elimination &amp; Dead Pieces</h3>
        <table className="table" style={{ maxWidth: '360px', marginBottom: '0.85rem' }}>
          <thead>
            <tr>
              <th>Piece</th>
              <th>Capture Points</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Pawn (P)</td><td><strong>+1</strong></td></tr>
            <tr><td>Knight (N)</td><td><strong>+3</strong></td></tr>
            <tr><td>King (K)</td><td><strong>+3</strong></td></tr>
            <tr><td>Bishop (B)</td><td><strong>+5</strong></td></tr>
            <tr><td>Boat / Rook (R)</td><td><strong>+5</strong></td></tr>
          </tbody>
        </table>
        <ul className="rules-list">
          <li>
            <strong>King Capture:</strong> Capturing an active opponent&apos;s King immediately
            eliminates that player. All of their remaining pieces turn <strong>grey (dead)</strong>:
            they stay on the board as blockers, can be captured by any active player, and are worth{' '}
            <strong>0 points</strong>.
          </li>
          <li>
            <strong>Resignation &amp; Timeout:</strong> Resigning (or running out of time) eliminates
            you and turns all of your pieces — <strong>including your King</strong> — dead on the board.
          </li>
          <li>
            <strong>Dead Kings Keep Their Value:</strong> Capturing a standing dead King still
            awards <strong>+3 points</strong>.
          </li>
        </ul>
      </div>

      <div className="card">
        <h3>4. Double &amp; Triple Check Bonus</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          When your move <strong>newly threatens</strong> multiple active enemy Kings simultaneously
          (adding at least one new attacking piece/square threat that did not exist before your move):
        </p>
        <ul className="rules-list">
          <li><strong>2 newly threatened active enemy Kings (Double Check):</strong> <strong>+1 point</strong></li>
          <li><strong>3 newly threatened active enemy Kings (Triple Check):</strong> <strong>+5 points</strong></li>
          <li>
            Discovered checks count — including unblocking a <strong>third active player&apos;s</strong>{' '}
            slider onto an enemy King.
          </li>
          <li>
            Standing unchanged checks and dead Kings do <strong>not</strong> count toward the bonus.
          </li>
        </ul>
      </div>

      <div className="card">
        <h3>5. Game End, Draws &amp; Winning</h3>
        <ul className="rules-list">
          <li>
            <strong>Last King Standing:</strong> When only 1 active player remains, the game ends
            immediately. The last survivor collects <strong>+3 points</strong> for every standing
            dead King still on the board.
          </li>
          <li>
            <strong>Threefold Repetition:</strong> Occurs if the exact same board position (pieces,
            dead flags, and turn) repeats 3 times since the last capture, pawn move, resignation, or
            check bonus.
          </li>
          <li>
            <strong>50-Move Rule:</strong> <code>50 × active players</code> plies (200 with 4 players,
            150 with 3, 100 with 2) without a capture, pawn move, or resignation.
          </li>
          <li>
            <strong>Draw Scoring:</strong> Every active survivor receives <strong>+2 points</strong>,
            plus any standing dead Kings (3 pts each) split evenly via integer division:{' '}
            <code>floor((dead_kings × 3) / survivors)</code>. Eliminated players receive 0.
          </li>
          <li>
            <strong>Winner:</strong> The player with the <strong>highest total score</strong> wins
            (ties are possible).
          </li>
        </ul>
      </div>
    </div>
  );
};
