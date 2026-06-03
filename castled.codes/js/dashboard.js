(function () {
  "use strict";

  var TOOL_URLS = {
    audio: "https://audio.castled.codes/",
    video: "https://video.castled.codes/",
    bannercraft: "https://banner.castled.codes/",
  };

  var route = document.body.getAttribute("data-dashboard-route") || "";
  var emailEl = document.getElementById("dashboard-email");
  var alertEl = document.getElementById("dashboard-alert");
  var logoutBtn = document.getElementById("dashboard-logout-btn");
  var routeLinks = Array.prototype.slice.call(document.querySelectorAll("[data-route-link]"));
  var inputEl = document.getElementById("converter-input");
  var outputEl = document.getElementById("converter-output");
  var bbcodeToMdBtn = document.getElementById("bbcode-to-md-btn");
  var mdToBbcodeBtn = document.getElementById("md-to-bbcode-btn");
  var clearBtn = document.getElementById("converter-clear-btn");
  var swapBtn = document.getElementById("converter-swap-btn");
  var copyButtons = Array.prototype.slice.call(document.querySelectorAll("[data-copy-target]"));
  var audioFrame = document.getElementById("audio-replacer-frame");
  var audioLink = document.getElementById("audio-replacer-link");
  var videoFrame = document.getElementById("video-transformer-frame");
  var videoLink = document.getElementById("video-transformer-link");
  var bannerFrame = document.getElementById("banner-craft-frame");
  var bannerLink = document.getElementById("banner-craft-link");

  function showAlert(message, tone) {
    if (!alertEl) return;
    if (!message) {
      alertEl.hidden = true;
      alertEl.textContent = "";
      alertEl.className = "dashboard-alert";
      return;
    }

    alertEl.hidden = false;
    alertEl.textContent = message;
    alertEl.className = "dashboard-alert" + (tone ? " is-" + tone : "");
  }

  function redirectHome() {
    window.location.replace("/");
  }

  function markActiveRoute() {
    routeLinks.forEach(function (link) {
      var isActive = link.getAttribute("data-route-link") === route;
      link.classList.toggle("is-active", isActive);
      link.setAttribute("aria-current", isActive ? "page" : "false");
    });
  }

  function applyToolUrls() {
    if (audioFrame) audioFrame.src = TOOL_URLS.audio;
    if (audioLink) audioLink.href = TOOL_URLS.audio;
    if (videoFrame) videoFrame.src = TOOL_URLS.video;
    if (videoLink) videoLink.href = TOOL_URLS.video;
    if (bannerFrame) bannerFrame.src = TOOL_URLS.bannercraft;
    if (bannerLink) bannerLink.href = TOOL_URLS.bannercraft;
  }

  function makePlaceholderStore() {
    var values = [];
    return {
      take: function (value) {
        var token = "__EMBED_PLACEHOLDER_" + values.length + "__";
        values.push(value);
        return token;
      },
      restore: function (text) {
        return values.reduce(function (result, value, index) {
          var token = "__EMBED_PLACEHOLDER_" + index + "__";
          var indentedValueMatcher = new RegExp("(^|\\n)([ \\t]*)" + token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
          var withIndentedBlocks = result.replace(indentedValueMatcher, function (_, lineStart, indent) {
            return lineStart + indent + String(value).replace(/\n/g, "\n" + indent);
          });
          return withIndentedBlocks.split(token).join(value);
        }, text);
      },
    };
  }

  function trimEmptyLines(value) {
    return value.replace(/^\s+|\s+$/g, "");
  }

  function normalizeTagArgument(value) {
    return trimEmptyLines(String(value || "")).replace(/^(['"])([\s\S]*?)\1$/, "$2");
  }

  function protectTagBlocks(text, store, tags, handler) {
    tags.forEach(function (tag) {
      var pattern = new RegExp("\\[" + tag + "(?:=([^\\]]+))?\\]([\\s\\S]*?)\\[\\/" + tag + "\\]", "gi");
      text = text.replace(pattern, function (_match, arg, body) {
        return store.take(handler(tag.toUpperCase(), arg, body));
      });
    });
    return text;
  }

  function convertListBlockToMarkdown(listType, body) {
    var parts = [];
    var tokenPattern = /\[LIST(?:=[^\]]+)?\]|\[\/LIST\]|\[\*\]/gi;
    var depth = 0;
    var lastIndex = 0;
    var current = "";
    var hasItem = false;
    var match;

    while ((match = tokenPattern.exec(body))) {
      current += body.slice(lastIndex, match.index);

      if (/^\[\*\]$/i.test(match[0]) && depth === 0) {
        if (hasItem) parts.push(trimEmptyLines(current));
        current = "";
        hasItem = true;
      } else {
        if (/^\[LIST/i.test(match[0])) depth += 1;
        if (/^\[\/LIST\]$/i.test(match[0])) depth = Math.max(0, depth - 1);
        current += match[0];
      }

      lastIndex = tokenPattern.lastIndex;
    }

    current += body.slice(lastIndex);
    if (hasItem) parts.push(trimEmptyLines(current));

    parts = parts.filter(Boolean);

    if (!parts.length) return trimEmptyLines(body);

    if (listType === "1") {
      return parts.map(function (item, index) {
        var converted = trimEmptyLines(convertListBlocksToMarkdown(item));
        var lines = converted.split("\n");
        return index + 1 + ". " + lines[0] + (lines.length > 1 ? "\n" + lines.slice(1).map(function (line) {
          return line ? "  " + line : line;
        }).join("\n") : "");
      }).join("\n");
    }

    return parts.map(function (item) {
      var converted = trimEmptyLines(convertListBlocksToMarkdown(item));
      var lines = converted.split("\n");
      return "- " + lines[0] + (lines.length > 1 ? "\n" + lines.slice(1).map(function (line) {
        return line ? "  " + line : line;
      }).join("\n") : "");
    }).join("\n");
  }

  function findMatchingListClose(text, startIndex) {
    var tokenPattern = /\[LIST(?:=[^\]]+)?\]|\[\/LIST\]/gi;
    var depth = 1;
    var match;

    tokenPattern.lastIndex = startIndex;
    while ((match = tokenPattern.exec(text))) {
      if (/^\[LIST/i.test(match[0])) depth += 1;
      if (/^\[\/LIST\]$/i.test(match[0])) depth -= 1;
      if (depth === 0) {
        return {
          index: match.index,
          length: match[0].length,
        };
      }
    }

    return null;
  }

  function convertListBlocksToMarkdown(text) {
    var output = "";
    var cursor = 0;
    var listPattern = /\[LIST(?:=([^\]]+))?\]/gi;
    var match;

    while ((match = listPattern.exec(text))) {
      var closing = findMatchingListClose(text, listPattern.lastIndex);
      if (!closing) break;

      output += text.slice(cursor, match.index);
      output += convertListBlockToMarkdown((match[1] || "").trim(), text.slice(listPattern.lastIndex, closing.index));
      cursor = closing.index + closing.length;
      listPattern.lastIndex = cursor;
    }

    return output + text.slice(cursor);
  }

  function stripOuterBoldMarkup(text) {
    var value = trimEmptyLines(text);
    var previous;

    do {
      previous = value;
      value = value
        .replace(/^\[B\]([\s\S]*?)\[\/B\]$/i, "$1")
        .replace(/^\*\*([\s\S]*?)\*\*$/, "$1");
    } while (value !== previous);

    return trimEmptyLines(value);
  }

  function convertInlineBbcodeFragment(text) {
    var result = String(text || "");

    result = result.replace(/\[B\]([\s\S]*?)\[\/B\]/gi, "**$1**");
    result = result.replace(/\[I\]([\s\S]*?)\[\/I\]/gi, "*$1*");
    result = result.replace(/\[U\]([\s\S]*?)\[\/U\]/gi, "<u>$1</u>");
    result = result.replace(/\[S\]([\s\S]*?)\[\/S\]/gi, "~~$1~~");
    result = result.replace(/\[COLOR=[^\]]+\]([\s\S]*?)\[\/COLOR\]/gi, "$1");
    result = result.replace(/\[FONT=[^\]]+\]([\s\S]*?)\[\/FONT\]/gi, "$1");
    result = result.replace(/\[SIZE=[^\]]+\]([\s\S]*?)\[\/SIZE\]/gi, "$1");
    result = result.replace(/\[(LEFT|CENTER|RIGHT)\]([\s\S]*?)\[\/\1\]/gi, "$2");
    result = result.replace(/\[URL=([^\]]+)\]([\s\S]*?)\[\/URL\]/gi, "$2");
    result = result.replace(/\[URL\]([\s\S]*?)\[\/URL\]/gi, "$1");

    return trimEmptyLines(result.replace(/\[\/?[A-Z*]+(?:=[^\]]+)?\]/gi, ""));
  }

  function convertSizeTagToMarkdown(size, body) {
    var numericSize = parseFloat(String(size || "").replace(/[^\d.]/g, ""));
    var content = trimEmptyLines(body);
    var headingText = stripOuterBoldMarkup(content);

    if (!content) return "";
    if (!isFinite(numericSize)) return content;

    if (numericSize >= 6 && !/\n{2,}/.test(content)) return "# " + headingText;
    if (numericSize >= 5 && !/\n{2,}/.test(content)) return "## " + headingText;
    if (numericSize >= 4 && !/\n{2,}/.test(content)) return "### " + headingText;
    if (numericSize <= 2) return content;

    return content;
  }

  function convertAlignedBlockToMarkdown(alignment, body) {
    var content = trimEmptyLines(body);

    if (!content) return "";
    if (/\n/.test(content) || /^(#|!|\- |\d+\. |> |```|\| )/m.test(content)) return content;

    return '<div align="' + String(alignment).toLowerCase() + '">' + content + "</div>";
  }

  function convertTablesToMarkdown(text) {
    return text.replace(/\[TABLE\]([\s\S]*?)\[\/TABLE\]/gi, function (_, tableBody) {
      var rowMatches = tableBody.match(/\[TR[0-9]*\]([\s\S]*?)\[\/TR[0-9]*\]/gi);
      if (!rowMatches || !rowMatches.length) return trimEmptyLines(tableBody);

      var rows = rowMatches.map(function (rowMatch) {
        var cells = [];
        rowMatch.replace(/\[(TH|TD[0-9]*)\]([\s\S]*?)\[\/\1\]/gi, function (__unused, tag, cellBody) {
          cells.push({
            isHeader: /^TH$/i.test(tag),
            content: trimEmptyLines(cellBody).replace(/\n+/g, " "),
          });
          return "";
        });
        return cells;
      }).filter(function (row) {
        return row.length > 0;
      });

      if (!rows.length) return trimEmptyLines(tableBody);

      var maxColumns = rows.reduce(function (largest, row) {
        return Math.max(largest, row.length);
      }, 0);

      rows = rows.map(function (row) {
        while (row.length < maxColumns) row.push({ isHeader: false, content: "" });
        return row;
      });

      var headerRow = rows[0];
      var markdown = [];
      markdown.push("| " + headerRow.map(function (cell) { return cell.content || " "; }).join(" | ") + " |");
      markdown.push("| " + headerRow.map(function () { return "---"; }).join(" | ") + " |");

      rows.slice(1).forEach(function (row) {
        markdown.push("| " + row.map(function (cell) { return cell.content || " "; }).join(" | ") + " |");
      });

      return markdown.join("\n");
    });
  }

  function convertIndentToMarkdown(body) {
    return trimEmptyLines(body).split("\n").map(function (line) {
      return line ? "> " + line : ">";
    }).join("\n");
  }

  function bbcodeToMarkdown(input) {
    var text = (input || "").replace(/\r\n/g, "\n");
    var store = makePlaceholderStore();

    text = protectTagBlocks(text, store, ["PLAIN"], function (_tag, _arg, body) {
      return body;
    });

    text = protectTagBlocks(text, store, ["CODE", "PHP", "HTML"], function (tag, _arg, body) {
      var language = tag === "CODE" ? "" : tag.toLowerCase();
      return "```" + language + "\n" + trimEmptyLines(body) + "\n```";
    });

    text = protectTagBlocks(text, store, ["ICODE"], function (_tag, _arg, body) {
      return "`" + trimEmptyLines(body) + "`";
    });

    while (/\[TABLE\]/i.test(text)) text = convertTablesToMarkdown(text);

    text = convertListBlocksToMarkdown(text);

    // Pre-pass: aligned blocks that contain images render as HTML to preserve
    // the original <p align="..."><a><img/></a></p> structure on roundtrip.
    text = text.replace(/\[(LEFT|CENTER|RIGHT)\]([\s\S]*?)\[\/\1\]/gi, function (match, alignment, body) {
      var trimmed = trimEmptyLines(body);
      if (!/\[IMG\]/i.test(trimmed)) return match;

      var html = trimmed
        .replace(/\[URL=([^\]]+)\]\s*\[IMG\]([\s\S]*?)\[\/IMG\]\s*\[\/URL\]/gi, function (_, href, src) {
          return '<a href="' + normalizeTagArgument(href) + '"><img src="' + trimEmptyLines(src) + '" alt="" /></a>';
        })
        .replace(/\[IMG\]([\s\S]*?)\[\/IMG\]/gi, function (_, src) {
          return '<img src="' + trimEmptyLines(src) + '" alt="" />';
        });

      return store.take('<p align="' + String(alignment).toLowerCase() + '">\n' + html + '\n</p>');
    });

    text = text.replace(/\[MEDIA=([^\]]+)\]([\s\S]*?)\[\/MEDIA\]/gi, function (_, site, mediaId) {
      var normalizedSite = normalizeTagArgument(site).toLowerCase();
      var value = trimEmptyLines(mediaId);
      var urlMap = {
        youtube: "https://www.youtube.com/watch?v=" + value,
        vimeo: "https://vimeo.com/" + value,
        dailymotion: "https://www.dailymotion.com/video/" + value,
        facebook: "https://www.facebook.com/watch/?v=" + value,
      };
      return "[Embedded " + normalizedSite + " media](" + (urlMap[normalizedSite] || value) + ")";
    });

    text = text.replace(/\[IMG\]([\s\S]*?)\[\/IMG\]/gi, function (_, body) {
      return "![](" + trimEmptyLines(body) + ")";
    });
    text = text.replace(/\[ATTACH(?:=([^\]]+))?\]([\s\S]*?)\[\/ATTACH\]/gi, function (_, mode, id) {
      return "[Attachment" + (mode ? " " + trimEmptyLines(mode) : "") + ": " + trimEmptyLines(id) + "]";
    });
    text = text.replace(/\[USER=([^\]]+)\]([\s\S]*?)\[\/USER\]/gi, function (_, id, label) {
      return "[" + convertInlineBbcodeFragment(label) + "](https://www.spigotmc.org/members/" + normalizeTagArgument(id) + "/)";
    });
    text = text.replace(/\[URL=([^\]]+)\]([\s\S]*?)\[\/URL\]/gi, function (_, link, label) {
      return "[" + convertInlineBbcodeFragment(label) + "](" + normalizeTagArgument(link) + ")";
    });
    text = text.replace(/\[URL\]([\s\S]*?)\[\/URL\]/gi, function (_, link) {
      var value = trimEmptyLines(link);
      return "[" + value + "](" + value + ")";
    });
    text = text.replace(/\[EMAIL=([^\]]+)\]([\s\S]*?)\[\/EMAIL\]/gi, function (_, email, label) {
      return "[" + trimEmptyLines(label) + "](mailto:" + normalizeTagArgument(email) + ")";
    });
    text = text.replace(/\[EMAIL\]([\s\S]*?)\[\/EMAIL\]/gi, function (_, email) {
      return "<" + trimEmptyLines(email) + ">";
    });
    text = text.replace(/\[COLOR=([^\]]+)\]([\s\S]*?)\[\/COLOR\]/gi, function (_, color, body) {
      return '<span style="color:' + trimEmptyLines(color) + ';">' + body + "</span>";
    });
    text = text.replace(/\[FONT=([^\]]+)\]([\s\S]*?)\[\/FONT\]/gi, function (_, font, body) {
      return '<span style="font-family:' + trimEmptyLines(font) + ';">' + body + "</span>";
    });
    text = text.replace(/\[SIZE=([^\]]+)\]([\s\S]*?)\[\/SIZE\]/gi, function (_, size, body) {
      return convertSizeTagToMarkdown(size, body);
    });
    text = text.replace(/\[(LEFT|CENTER|RIGHT)\]([\s\S]*?)\[\/\1\]/gi, function (_, alignment, body) {
      return convertAlignedBlockToMarkdown(alignment, body);
    });
    text = text.replace(/\[QUOTE=([^\]]+)\]([\s\S]*?)\[\/QUOTE\]/gi, function (_, author, body) {
      return "> " + trimEmptyLines(author) + " said:\n> " + trimEmptyLines(body).replace(/\n/g, "\n> ");
    });
    text = text.replace(/\[QUOTE\]([\s\S]*?)\[\/QUOTE\]/gi, function (_, body) {
      return "> " + trimEmptyLines(body).replace(/\n/g, "\n> ");
    });
    text = text.replace(/\[SPOILER=([^\]]+)\]([\s\S]*?)\[\/SPOILER\]/gi, function (_, title, body) {
      return "<details><summary>" + trimEmptyLines(title) + "</summary>\n" + trimEmptyLines(body) + "\n</details>";
    });
    text = text.replace(/\[SPOILER\]([\s\S]*?)\[\/SPOILER\]/gi, function (_, body) {
      return ">!" + trimEmptyLines(body) + "!<";
    });

    while (/\[INDENT\]/i.test(text)) {
      text = text.replace(/\[INDENT\]([\s\S]*?)\[\/INDENT\]/gi, function (_, body) {
        return convertIndentToMarkdown(body);
      });
    }

    text = text.replace(/\[B\]([\s\S]*?)\[\/B\]/gi, "**$1**");
    text = text.replace(/\[I\]([\s\S]*?)\[\/I\]/gi, "*$1*");
    text = text.replace(/\[U\]([\s\S]*?)\[\/U\]/gi, "<u>$1</u>");
    text = text.replace(/\[S\]([\s\S]*?)\[\/S\]/gi, "~~$1~~");

    return trimEmptyLines(store.restore(text)).replace(/\n{3,}/g, "\n\n");
  }

  function parseMarkdownTable(block) {
    var lines = block.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
    if (lines.length < 2 || !/^\|?[\s:-]+\|[\s|:-]*$/.test(lines[1])) return null;

    function splitRow(row) {
      return row.replace(/^\||\|$/g, "").split("|").map(function (cell) {
        return cell.trim();
      });
    }

    return {
      headers: splitRow(lines[0]),
      rows: lines.slice(2).map(splitRow),
    };
  }

  function markdownTableToBbcode(block) {
    var table = parseMarkdownTable(block);
    if (!table) return block;

    var bbcode = "[TABLE][TR]";
    table.headers.forEach(function (header) {
      bbcode += "[TH]" + header + "[/TH]";
    });
    bbcode += "[/TR]";
    table.rows.forEach(function (row) {
      bbcode += "[TR]";
      row.forEach(function (cell) {
        bbcode += "[TD]" + cell + "[/TD]";
      });
      bbcode += "[/TR]";
    });
    bbcode += "[/TABLE]";
    return bbcode;
  }

  function markdownListsToBbcode(text) {
    var blocks = text.split(/\n{2,}/);
    return blocks.map(function (block) {
      var lines = block.split("\n");
      if (lines.every(function (line) { return /^\s*[-*+]\s+/.test(line); })) {
        return "[LIST]\n" + lines.map(function (line) {
          return "[*]" + line.replace(/^\s*[-*+]\s+/, "");
        }).join("\n") + "\n[/LIST]";
      }
      if (lines.every(function (line) { return /^\s*\d+\.\s+/.test(line); })) {
        return "[LIST=1]\n" + lines.map(function (line) {
          return "[*]" + line.replace(/^\s*\d+\.\s+/, "");
        }).join("\n") + "\n[/LIST]";
      }
      return markdownTableToBbcode(block);
    }).join("\n\n");
  }

  function markdownQuotesToBbcode(text) {
    var blocks = text.split(/\n{2,}/);
    return blocks.map(function (block) {
      var lines = block.split("\n");
      if (!lines.every(function (line) { return /^>\s?/.test(line); })) return block;
      var stripped = lines.map(function (line) {
        return line.replace(/^>\s?/, "");
      });
      if (stripped.length > 1 && / said:$/.test(stripped[0])) {
        return "[QUOTE=" + stripped[0].replace(/ said:$/, "") + "]" + stripped.slice(1).join("\n") + "[/QUOTE]";
      }
      return "[QUOTE]" + stripped.join("\n") + "[/QUOTE]";
    }).join("\n\n");
  }

  function markdownHeadingsToBbcode(text) {
    return text.replace(/^(#{1,6})[ \t]+(.+)$/gm, function (_, hashes, body) {
      var level = hashes.length;
      var content = trimEmptyLines(body).replace(/[ \t]+#+\s*$/, "");

      if (level === 1) return "[SIZE=6][B]" + content + "[/B][/SIZE]";
      if (level === 2) return "[SIZE=5][B]" + content + "[/B][/SIZE]";
      return "[B]" + content + "[/B]";
    });
  }

  function markdownToBbcode(input) {
    var text = (input || "").replace(/\r\n/g, "\n");
    var store = makePlaceholderStore();

    text = text.replace(/```(\w+)?\n([\s\S]*?)```/g, function (_, language, body) {
      var tag = "CODE";
      if (language && String(language).toLowerCase() === "php") tag = "PHP";
      if (language && String(language).toLowerCase() === "html") tag = "HTML";
      return store.take("[" + tag + "]" + trimEmptyLines(body) + "[/" + tag + "]");
    });
    text = text.replace(/`([^`\n]+)`/g, function (_, body) {
      return store.take("[ICODE]" + body + "[/ICODE]");
    });

    text = markdownHeadingsToBbcode(text);
    text = text.replace(/<details>\s*<summary>([\s\S]*?)<\/summary>\s*([\s\S]*?)<\/details>/gi, function (_, title, body) {
      return "[SPOILER=" + trimEmptyLines(title) + "]" + trimEmptyLines(body) + "[/SPOILER]";
    });
    text = text.replace(/>!([\s\S]*?)!</g, function (_, body) {
      return "[SPOILER]" + trimEmptyLines(body) + "[/SPOILER]";
    });
    text = text.replace(/<div\s+align=["'](left|center|right)["']\s*>([\s\S]*?)<\/div>/gi, function (_, alignment, body) {
      return "[" + String(alignment).toUpperCase() + "]" + body + "[/" + String(alignment).toUpperCase() + "]";
    });
    text = text.replace(/<p\s+align=["'](left|center|right)["']\s*>([\s\S]*?)<\/p>/gi, function (_, alignment, body) {
      var content = trimEmptyLines(body);
      var tagName = String(alignment).toUpperCase();
      // If the block contains <a><img> or <img> tags, treat it as a pill row:
      // convert nested HTML inline and strip whitespace between consecutive
      // [URL]/[IMG] pairs so they render on a single line in BBCode.
      if (/<a\s+[^>]*?href|<img\s/i.test(content)) {
        var processed = content
          .replace(/<a\s+[^>]*?href=["']([^"']+)["'][^>]*>\s*<img\s+[^>]*?src=["']([^"']+)["'][^>]*?\/?\s*>(?:\s*<\/a>)?/gi, function (__, href, src) {
            return "[URL=" + href + "][IMG]" + src + "[/IMG][/URL]";
          })
          .replace(/<img\s+[^>]*?src=["']([^"']+)["'][^>]*\/?>/gi, function (__, src) {
            return "[IMG]" + src + "[/IMG]";
          });
        processed = processed.replace(/(\[\/URL\]|\[\/IMG\])\s+(?=\[URL=|\[IMG\])/g, "$1");
        return "[" + tagName + "]" + processed + "[/" + tagName + "]";
      }
      return "[" + tagName + "]" + content + "[/" + tagName + "]";
    });
    text = text.replace(/<(h[1-6])\s+align=["'](left|center|right)["']\s*>([\s\S]*?)<\/\1>/gi, function (_, tag, alignment, body) {
      var level = parseInt(tag.slice(1), 10);
      var sized = level === 1 ? "[SIZE=6][B]" + trimEmptyLines(body) + "[/B][/SIZE]"
                : level === 2 ? "[SIZE=5][B]" + trimEmptyLines(body) + "[/B][/SIZE]"
                : "[B]" + trimEmptyLines(body) + "[/B]";
      return "[" + String(alignment).toUpperCase() + "]" + sized + "[/" + String(alignment).toUpperCase() + "]";
    });
    text = text.replace(/<a\s+[^>]*?href=["']([^"']+)["'][^>]*>\s*<img\s+[^>]*?src=["']([^"']+)["'][^>]*?\/?\s*>(?:\s*<\/a>)?/gi, function (_, href, src) {
      return "[URL=" + href + "][IMG]" + src + "[/IMG][/URL]";
    });
    text = text.replace(/<img\s+[^>]*?src=["']([^"']+)["'][^>]*\/?>/gi, function (_, src) {
      return "[IMG]" + src + "[/IMG]";
    });
    // Markdown linked image: [![alt](src)](href) → [URL=href][IMG]src[/IMG][/URL]
    text = text.replace(/\[!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, function (_, src, href) {
      return "[URL=" + trimEmptyLines(href) + "][IMG]" + trimEmptyLines(src) + "[/IMG][/URL]";
    });
    text = text.replace(/<u>([\s\S]*?)<\/u>/gi, "[U]$1[/U]");
    text = text.replace(/<span style="color:([^";]+);?">([\s\S]*?)<\/span>/gi, function (_, color, body) {
      return "[COLOR=" + trimEmptyLines(color) + "]" + body + "[/COLOR]";
    });
    text = text.replace(/<span style="font-family:([^";]+);?">([\s\S]*?)<\/span>/gi, function (_, font, body) {
      return "[FONT=" + trimEmptyLines(font) + "]" + body + "[/FONT]";
    });
    text = text.replace(/<span style="font-size:([^";]+);?">([\s\S]*?)<\/span>/gi, function (_, size, body) {
      return "[SIZE=" + trimEmptyLines(size).replace(/em$/, "") + "]" + body + "[/SIZE]";
    });
    text = text.replace(/!\[[^\]]*?\]\(([^)]+)\)/g, function (_, url) {
      return "[IMG]" + trimEmptyLines(url) + "[/IMG]";
    });
    text = text.replace(/\[([^\]]+)\]\(mailto:([^)]+)\)/g, function (_, label, email) {
      return "[EMAIL=" + trimEmptyLines(email) + "]" + label + "[/EMAIL]";
    });
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, function (_, label, url) {
      if (/https:\/\/www\.spigotmc\.org\/members\/(\d+)\//.test(url)) {
        return "[USER=" + RegExp.$1 + "]" + label + "[/USER]";
      }
      if (label === url) return "[URL]" + url + "[/URL]";
      return "[URL=" + url + "]" + label + "[/URL]";
    });
    text = text.replace(/\*\*([\s\S]*?)\*\*/g, "[B]$1[/B]");
    text = text.replace(/(^|[^\*])\*([^\*\n][\s\S]*?)\*(?!\*)/g, "$1[I]$2[/I]");
    text = text.replace(/~~([\s\S]*?)~~/g, "[S]$1[/S]");
    text = markdownListsToBbcode(text);
    text = markdownQuotesToBbcode(text);

    return trimEmptyLines(store.restore(text)).replace(/\n{3,}/g, "\n\n");
  }

  async function copyTarget(id) {
    var element = document.getElementById(id);
    if (!element) return;
    try {
      await navigator.clipboard.writeText(element.value || element.textContent || "");
      showAlert("Copied to clipboard.", "success");
    } catch (_error) {
      showAlert("Clipboard copy failed.", "error");
    }
  }

  async function loadSession() {
    try {
      var response = await fetch("/api/admin/session", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      var data = await response.json().catch(function () {
        return null;
      });

      if (!data || data.configured === false || data.denied || !data.authenticated) {
        redirectHome();
        return;
      }

      if (emailEl) emailEl.textContent = data.email || "Authenticated";
      showAlert("", "");
    } catch (_error) {
      redirectHome();
    }
  }

  async function logout() {
    if (logoutBtn) logoutBtn.disabled = true;
    try {
      await fetch("/api/admin/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
    } catch (_error) {
      // Redirect regardless of logout transport failure.
    }
    redirectHome();
  }

  if (bbcodeToMdBtn && inputEl && outputEl) {
    bbcodeToMdBtn.addEventListener("click", function () {
      outputEl.value = bbcodeToMarkdown(inputEl.value);
      showAlert("Converted BBCode to Markdown.", "success");
    });
  }

  if (mdToBbcodeBtn && inputEl && outputEl) {
    mdToBbcodeBtn.addEventListener("click", function () {
      outputEl.value = markdownToBbcode(inputEl.value);
      showAlert("Converted Markdown to BBCode.", "success");
    });
  }

  if (clearBtn && inputEl && outputEl) {
    clearBtn.addEventListener("click", function () {
      inputEl.value = "";
      outputEl.value = "";
      showAlert("", "");
    });
  }

  if (swapBtn && inputEl && outputEl) {
    swapBtn.addEventListener("click", function () {
      var currentInput = inputEl.value;
      inputEl.value = outputEl.value;
      outputEl.value = currentInput;
    });
  }

  copyButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      copyTarget(button.getAttribute("data-copy-target"));
    });
  });

  if (logoutBtn) logoutBtn.addEventListener("click", logout);

  markActiveRoute();
  applyToolUrls();
  loadSession();
})();
