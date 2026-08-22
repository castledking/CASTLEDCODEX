/**
 * The dashboard's chess board, built on chessground with chess.js for move hints.
 *
 * Two jobs, deliberately kept apart from authority:
 *
 * - chessground draws the position and handles dragging. It has no rules of its own.
 * - chess.js supplies legal destinations so pieces snap and illegal drags are refused before
 *   they leave the browser, and it applies the move locally so the board answers immediately.
 *
 * Neither decides anything. The plugin owns the rules and rejects whatever it disagrees with, and
 * the authoritative FEN that comes back overwrites whatever was drawn here. The local application
 * exists only so the board does not sit still for a round trip; if the server disagrees, the next
 * update corrects it.
 *
 * Vendored rather than loaded from a CDN so an admin page pulls no third-party script at runtime.
 * chessground is GPL-3.0; chess.js is BSD-2-Clause.
 */
import { Chessground } from "/js/vendor/chessground/chessground.js?v=3";
import { Chess } from "/js/vendor/chessjs/chess.js?v=3";
import { playChessSound } from "/js/chess-sounds.js?v=2";

/** @returns {Map<string, string[]>} legal destinations per origin square, as chessground wants */
function destinations(chess) {
  var dests = new Map();

  chess.moves({ verbose: true }).forEach(function (move) {
    if (!dests.has(move.from)) dests.set(move.from, []);
    dests.get(move.from).push(move.to);
  });

  return dests;
}

function countPieces(fen) {
  var board = String(fen).split(" ")[0] || "";
  var count = 0;
  for (var i = 0; i < board.length; i++) {
    if (/[a-zA-Z]/.test(board.charAt(i))) count++;
  }
  return count;
}

export class DashboardBoard {
  /**
   * @param {HTMLElement} element where to mount the board
   * @param {function(string):void} onMove called with a UCI move once one is played
   * @param {object} [options]
   * @param {boolean} [options.premove] allow moving before it is your turn (default true)
   */
  constructor(element, onMove, options) {
    options = options || {};
    this.onMove = onMove;
    this.chess = new Chess();
    this.orientation = "white";
    this.fen = null; // the last authoritative position, to fall back to when a move is refused
    this.playAs = null;
    this.pieceCount = null; // pieces in the last drawn position, to tell captures from moves
    this.sounds = options.sounds !== false;
    this.audio = {};

    this.ground = Chessground(element, {
      movable: { free: false, color: "white", dests: new Map(), showDests: true },
      // Premoves are chessground's own: it queues the drop and shows the marker, and plays it
      // itself once the position says it is our turn. Whether the queued move is actually
      // legal stays chess.js's job, checked at the moment it comes due.
      premovable: { enabled: options.premove !== false, showDests: true, castle: true },
      draggable: { showGhost: true },
      animation: { enabled: true, duration: 150 },
      highlight: { lastMove: true, check: true },
      events: { move: (from, to) => this.handleMove(from, to) },
    });
  }

  /**
   * Draws a position.
   *
   * @param {string} fen the authoritative position
   * @param {string} playAs which colour this viewer may move, or null to watch only
   */
  render(fen, playAs) {
    if (!fen) return;

    try {
      this.chess.load(fen);
    } catch (error) {
      return; // A position we cannot read is not one we should draw over a good one.
    }

    // An incoming position that differs from what was drawn is somebody else's move — unless
    // it matches what our own move predicted, which handleMove already announced. A queued
    // premove about to fire announces itself too, so neither plays twice.
    var incoming = this.fen !== fen && this.pieceCount !== null;
    var executingPremove = Boolean(this.ground.state.premovable.current);

    this.fen = fen;
    var before = this.pieceCount;
    this.pieceCount = countPieces(fen);
    this.playAs = playAs === "black" ? "black" : playAs === "white" ? "white" : null;

    var turn = this.chess.turn() === "w" ? "white" : "black";
    var mayMove = this.playAs === turn;

    this.ground.set({
      fen: fen.split(" ")[0],
      turnColor: turn,
      check: this.chess.inCheck(),
      orientation: this.playAs === "black" ? "black" : "white",
      // The colour stays ours even on the opponent's turn: that is what tells chessground a
      // premove is welcome. dests stay empty until it is genuinely our move, so real moves are
      // still gated by chess.js while queued ones only need to be plausible.
      movable: {
        free: false,
        color: this.playAs || undefined,
        dests: mayMove ? destinations(this.chess) : new Map(),
        showDests: true,
      },
    });

    // A premove comes due the moment the new position hands us the turn; chessground keeps it
    // queued through updates while we wait. It is only dropped here when nobody plays this
    // side any more — a spectator or an ended game has no business holding one.
    if (mayMove) {
      this.ground.playPremove();
    } else if (!this.playAs && this.ground.state.premovable.current) {
      this.ground.cancelPremove();
    }

    if (incoming && !(executingPremove && this.playAs === turn)) {
      this.playSound(this.pieceCount < before ? "capture" : "move");
    }
  }

  /** Plays a named sound through the shared dual-pipeline engine (Web Audio first, HTML
   * audio element as fallback). Failures are logged rather than swallowed so a silent board
   * can be told apart from a broken one in the console. */
  playSound(name) {
    if (!this.sounds) return;
    playChessSound(name).then(
      function (via) { console.info("[chess] sound: " + name + " (" + via + ")"); },
      function (error) { console.warn("[chess] could not play '" + name + "': " + error.message); }
    );
  }

  /**
   * Handles a piece being dropped, applying it locally so the board answers at once.
   *
   * chess.js has already vouched for the move being legal in this position, so applying it here
   * is a prediction rather than a guess — and the server's next update replaces it regardless.
   */
  handleMove(from, to) {
    var move = null;

    try {
      // Always a queen: offering the choice needs a picker the panel does not have, and a queen
      // is right in all but a handful of studies.
      move = this.chess.move({ from: from, to: to, promotion: "q" });
    } catch (error) {
      move = null;
    }

    if (!move) {
      // Not legal here — a queued premove that came due against a pin, say. chessground has
      // already drawn the pieces moved, so fall back to the authoritative position at once
      // rather than leaving a phantom move on the board until the next update.
      this.render(this.fen, this.playAs);
      return;
    }

    // Show the position the move produces straight away, including the rook of a castle and the
    // captured pawn of an en passant, which moving one piece would not.
    this.ground.set({
      fen: this.chess.fen().split(" ")[0],
      turnColor: this.chess.turn() === "w" ? "white" : "black",
      check: this.chess.inCheck(),
      movable: { dests: new Map() },
    });

    // Record what we predict the authoritative frame will say, so its render recognises the
    // position as already known and stays quiet instead of sounding the move twice.
    this.fen = this.chess.fen();
    this.pieceCount = countPieces(this.fen);

    this.playSound(move.captured ? "capture" : "move");

    this.onMove(move.from + move.to + (move.promotion || ""));
  }
}
