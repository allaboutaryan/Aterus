package expo.modules.t3composereditor

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import org.json.JSONObject
import org.json.JSONArray

internal object AterusComposerClipboard {
  // Pasted thread links become chips in JS; packages/shared/src/threadLinks.ts parses them.
  fun hasThreadLink(text: String): Boolean =
    text.contains("aterus-thread://v2/") || text.contains("https://aterus-app.pages.dev/threads/")

  // Clipboard bridges can echo our text back without its HTML context metadata.
  private var copiedContext: Pair<String, String>? = null

  private val htmlOpenTagRegex = Regex("<html(?=[\\s>])", RegexOption.IGNORE_CASE)
  private val htmlFragmentAttrRegex =
    Regex(
      """^(?:\s*<!DOCTYPE[^>]*>)?\s*<(?:html|div|pre)\b[^>]*""" +
        """\bdata-aterus-context-fragment=(?:"[^"]+"|'[^']+')""",
      RegexOption.IGNORE_CASE
    )

  private fun hasContextFragmentAttribute(html: String): Boolean =
    htmlFragmentAttrRegex.containsMatchIn(html)

  private fun filterFragment(text: String, fragment: String): Pair<String, String>? {
    val payload = try {
      JSONObject(fragment)
    } catch (_: Exception) {
      null
    }
    val records = payload?.optJSONArray("records")
    if (payload == null || records == null) return null
    val all = (0 until records.length()).map { records.getJSONObject(it) }
    val selected = all.filter { text.contains("/${it.optString("contextId")})") }.toMutableList()
    val screenshots = selected.map { it.optString("screenshotContextId") }.toSet()
    selected.addAll(
      all.filter {
        screenshots.contains(it.optString("contextId")) &&
          !selected.contains(it)
      }
    )
    return if (selected.isEmpty()) {
      null
    } else {
      payload.put("records", JSONArray(selected))
      val serialized = payload.toString()
      val encoded = java.net.URLEncoder.encode(serialized, "UTF-8").replace("+", "%20")
      serialized to encoded
    }
  }

  private fun htmlWithFragment(existingHtml: String?, text: String, encoded: String): String =
    when {
      existingHtml.isNullOrEmpty() -> {
        val escaped = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        "<pre data-aterus-context-fragment=\"$encoded\">$escaped</pre>"
      }
      hasContextFragmentAttribute(existingHtml) -> existingHtml
      else -> {
        val match = htmlOpenTagRegex.find(existingHtml)
        if (match != null) {
          existingHtml.replaceRange(
            match.range,
            "${match.value} data-aterus-context-fragment=\"$encoded\""
          )
        } else {
          "<div data-aterus-context-fragment=\"$encoded\">$existingHtml</div>"
        }
      }
    }

  @Synchronized
  fun write(context: Context, text: String, fragment: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val filtered = filterFragment(text, fragment)
    if (filtered == null) {
      copiedContext = null
      clipboard.setPrimaryClip(ClipData.newPlainText("Aterus", text))
      return
    }
    val (serialized, encoded) = filtered
    copiedContext = text to serialized
    clipboard.setPrimaryClip(
      ClipData.newHtmlText(
        "Aterus",
        text,
        htmlWithFragment(null, text, encoded)
      )
    )
  }

  @Synchronized
  fun attach(context: Context, text: String, fragment: String, expectedText: String? = null) {
    val filtered = filterFragment(text, fragment) ?: return
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = clipboard.primaryClip
    val item = if (clip != null && clip.itemCount > 0) clip.getItemAt(0) else null
    if (item?.text?.toString() != (expectedText ?: text)) return
    val (serialized, encoded) = filtered
    copiedContext = text to serialized
    clipboard.setPrimaryClip(
      ClipData.newHtmlText(
        "Aterus",
        text,
        htmlWithFragment(item.htmlText, text, encoded)
      )
    )
  }

  @Synchronized
  fun read(context: Context): Map<String, String> {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = clipboard.primaryClip
    val item = if (clip != null && clip.itemCount > 0) clip.getItemAt(0) else null
    val text = item?.text?.toString() ?: ""
    val html = item?.htmlText ?: ""
    val copied = copiedContext?.takeIf {
      clip?.itemCount == 1 && item?.uri == null && it.first == text
    }
    if (copied == null) copiedContext = null
    return mapOf(
      "text" to text,
      "html" to html,
      "fragment" to
        if (!hasContextFragmentAttribute(html)) copied?.second.orEmpty() else ""
    )
  }
}

class AterusComposerEditorModule : Module() {
  @Suppress("LongMethod") // A flat list of the view's props and events.
  override fun definition() = ModuleDefinition {
    Name("AterusComposerEditor")

    AsyncFunction("writeContextClipboard") { text: String, fragment: String ->
      AterusComposerClipboard.write(requireNotNull(appContext.reactContext), text, fragment)
    }

    AsyncFunction("attachContextClipboard") {
        text: String,
        fragment: String,
        expectedText: String?
      ->
      AterusComposerClipboard.attach(
        requireNotNull(appContext.reactContext),
        text,
        fragment,
        expectedText
      )
    }

    View(AterusComposerEditorView::class) {
      Prop("controlledDocumentJson") { view: AterusComposerEditorView, documentJson: String ->
        view.setControlledDocumentJson(documentJson)
      }
      Prop("themeJson") { view: AterusComposerEditorView, themeJson: String ->
        view.setThemeJson(themeJson)
      }
      Prop("clipboardFragment") { view: AterusComposerEditorView, fragment: String ->
        view.setClipboardFragment(fragment)
      }
      Prop("placeholder") { view: AterusComposerEditorView, placeholder: String ->
        view.setPlaceholder(placeholder)
      }
      Prop("placeholderHint") { view: AterusComposerEditorView, placeholderHint: String ->
        view.setPlaceholderHint(placeholderHint)
      }
      Prop("fontFamily") { view: AterusComposerEditorView, fontFamily: String ->
        view.setFontFamily(fontFamily)
      }
      Prop("fontSize") { view: AterusComposerEditorView, fontSize: Double ->
        view.setFontSize(fontSize.toFloat())
      }
      Prop("lineHeight") { view: AterusComposerEditorView, lineHeight: Double ->
        view.setLineHeight(lineHeight.toFloat())
      }
      Prop("contentInsetVertical") { view: AterusComposerEditorView, contentInsetVertical: Double ->
        view.setContentInsetVertical(contentInsetVertical.toInt())
      }

      Prop("singleLineCentered") { view: AterusComposerEditorView, singleLineCentered: Boolean ->
        view.setSingleLineCentered(singleLineCentered)
      }
      Prop("editable") { view: AterusComposerEditorView, editable: Boolean ->
        view.setEditable(editable)
      }
      Prop("readOnly") { view: AterusComposerEditorView, readOnly: Boolean ->
        view.setReadOnly(readOnly)
      }
      Prop("enterBehavior") { view: AterusComposerEditorView, behavior: String ->
        view.setEnterBehavior(behavior)
      }
      Prop("submitEnabled") { view: AterusComposerEditorView, enabled: Boolean ->
        view.setSubmitEnabled(enabled)
      }
      Prop("scrollEnabled") { view: AterusComposerEditorView, scrollEnabled: Boolean ->
        view.setScrollEnabled(scrollEnabled)
      }
      Prop("autoFocus") { view: AterusComposerEditorView, autoFocus: Boolean ->
        view.setAutoFocus(autoFocus)
      }
      Prop("autoCorrect") { view: AterusComposerEditorView, autoCorrect: Boolean ->
        view.setAutoCorrect(autoCorrect)
      }
      Prop("spellCheck") { view: AterusComposerEditorView, spellCheck: Boolean ->
        view.setSpellCheck(spellCheck)
      }
      Prop("textPasteThresholdBytes") { view: AterusComposerEditorView, threshold: Int ->
        view.setTextPasteThresholdBytes(threshold)
      }
      Prop("maxInputChars") { view: AterusComposerEditorView, maxInputChars: Int ->
        view.setMaxInputChars(maxInputChars)
      }

      Events(
        "onComposerChange",
        "onComposerSelectionChange",
        "onComposerFocus",
        "onComposerBlur",
        "onComposerSubmit",
        "onComposerPasteImages",
        "onComposerContextPress",
        "onComposerPasteContext",
        "onComposerPasteText",
        "onComposerContentSizeChange",
      )

      AsyncFunction("focus") { view: AterusComposerEditorView ->
        view.focusEditor()
      }
      AsyncFunction("blur") { view: AterusComposerEditorView ->
        view.blurEditor()
      }
      AsyncFunction("readState") { view: AterusComposerEditorView ->
        view.readState()
      }
      AsyncFunction("setSelection") { view: AterusComposerEditorView, start: Int, end: Int ->
        view.setSelection(start, end)
      }
    }
  }
}
