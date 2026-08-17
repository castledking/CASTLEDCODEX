/**
 * A minimal chess board for the dashboard.
 *
 * Renders a position from a FEN and reports attempted moves as UCI notation. It knows nothing
 * about the rules on purpose: the plugin owns them, and it rejects anything illegal. Deciding
 * legality here as well would mean two implementations that can disagree, and the browser's would
 * be the one an attacker controls.
 *
 * Drawn with Unicode pieces and CSS rather than a library, so the dashboard keeps its no-build,
 * no-dependency setup. If richer behaviour is wanted later — drag and drop, legal-move dots,
 * animations — cm-chessboard (MIT) plus chess.js (BSD) drops in behind this same interface.
 */
(function (global) {
  "use strict";

  var GLYPHS = {
    P: "♙", N: "♘", B: "♗", R: "♖", Q: "♕", K: "♔",
    p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚",
  };

  /**
   * Expands a FEN's placement field into 64 squares, rank 8 first.
   *
   * @param {string} fen a full FEN
   * @returns {Array<string|null>} the pieces, index 0 being a8
   */
  function squaresOf(fen) {
    var placement = String(fen || "").split(" ")[0];
    var squares = [];

    placement.split("/").forEach(function (rank) {
      rank.split("").forEach(function (character) {
        if (/\d/.test(character)) {
          for (var empty = 0; empty < Number(character); empty++) squares.push(null);
        } else {
          squares.push(character);
        }
      });
    });

    return squares;
  }

  /** @returns {string} the algebraic name of a square, given its index from a8 and the flip */
  function nameOf(index, flipped) {
    var position = flipped ? 63 - index : index;
    var file = String.fromCharCode(97 + (position % 8));
    var rank = 8 - Math.floor(position / 8);
    return file + rank;
  }

  /**
   * Mounts a board.
   *
   * @param {HTMLElement} element where to draw it
   * @param {function(string):void} onMove called with a UCI move when two squares are picked
   */
  function ChessBoard(element, onMove) {
    this.element = element;
    this.onMove = onMove;
    this.flipped = false;
    this.selected = null;
    this.fen = null;

    var board = this;
    element.addEventListener("click", function (event) {
      var cell = event.target.closest("[data-square]");
      if (!cell) return;
      board.pick(cell.dataset.square);
    });
  }

  /** Picks a square: the first names the origin, the second completes the move. */
  ChessBoard.prototype.pick = function (square) {
    if (!this.selected) {
      this.selected = square;
      this.render(this.fen);
      return;
    }

    if (this.selected === square) {
      this.selected = null;
      this.render(this.fen);
      return;
    }

    var move = this.selected + square;
    this.selected = null;

    // A pawn reaching the last rank always promotes to a queen here. Offering the choice needs
    // more of a UI than this board has, and a queen is right in all but a handful of studies.
    var moving = this.pieceAt(move.slice(0, 2));
    if (moving && moving.toLowerCase() === "p" && /[18]$/.test(square)) {
      move += "q";
    }

    this.render(this.fen);
    this.onMove(move);
  };

  /** @returns {string|null} the piece letter on a square in the current position */
  ChessBoard.prototype.pieceAt = function (square) {
    var squares = squaresOf(this.fen);
    for (var index = 0; index < 64; index++) {
      if (nameOf(index, false) === square) return squares[index];
    }
    return null;
  };

  ChessBoard.prototype.setFlipped = function (flipped) {
    this.flipped = flipped;
    this.render(this.fen);
  };

  ChessBoard.prototype.render = function (fen) {
    this.fen = fen;
    var squares = squaresOf(fen);
    var order = this.flipped ? squares.slice().reverse() : squares;
    var html = '<div class="cb-grid">';

    for (var index = 0; index < 64; index++) {
      var name = nameOf(index, this.flipped);
      var dark = (Math.floor(index / 8) + (index % 8)) % 2 === 1;
      var piece = order[index];

      html +=
        '<div class="cb-square' +
        (dark ? " cb-dark" : " cb-light") +
        (this.selected === name ? " cb-selected" : "") +
        '" data-square="' +
        name +
        '">' +
        (piece ? '<span class="cb-piece">' + GLYPHS[piece] + "</span>" : "") +
        "</div>";
    }

    this.element.innerHTML = html + "</div>";
  };

  global.ChessBoard = ChessBoard;
})(window);
