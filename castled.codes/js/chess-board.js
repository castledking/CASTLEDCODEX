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
import { Chessground } from "/js/vendor/chessground/chessground.js";
import { Chess } from "/js/vendor/chessjs/chess.js";

/** @returns {Map<string, string[]>} legal destinations per origin square, as chessground wants */
function destinations(chess) {
  var dests = new Map();

  chess.moves({ verbose: true }).forEach(function (move) {
    if (!dests.has(move.from)) dests.set(move.from, []);
    dests.get(move.from).push(move.to);
  });

  return dests;
}

export class DashboardBoard {
  /**
   * @param {HTMLElement} element where to mount the board
   * @param {function(string):void} onMove called with a UCI move once one is played
   */
  constructor(element, onMove) {
    this.onMove = onMove;
    this.chess = new Chess();
    this.orientation = "white";

    this.ground = Chessground(element, {
      movable: { free: false, color: "white", dests: new Map(), showDests: true },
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

    var turn = this.chess.turn() === "w" ? "white" : "black";
    var mayMove = playAs === turn;

    this.ground.set({
      fen: fen.split(" ")[0],
      turnColor: turn,
      check: this.chess.inCheck(),
      orientation: playAs === "black" ? "black" : "white",
      movable: {
        free: false,
        color: mayMove ? turn : undefined,
        dests: mayMove ? destinations(this.chess) : new Map(),
        showDests: true,
      },
    });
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
      return; // Not legal here; chessground will be corrected by the next authoritative render.
    }

    // Show the position the move produces straight away, including the rook of a castle and the
    // captured pawn of an en passant, which moving one piece would not.
    this.ground.set({
      fen: this.chess.fen().split(" ")[0],
      turnColor: this.chess.turn() === "w" ? "white" : "black",
      check: this.chess.inCheck(),
      movable: { dests: new Map() },
    });

    this.onMove(move.from + move.to + (move.promotion || ""));
  }
}
