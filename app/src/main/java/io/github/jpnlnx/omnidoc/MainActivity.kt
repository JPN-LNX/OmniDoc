package io.github.jpnlnx.omnidoc

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader

/**
 * Écran unique d'OmniDoc.
 *
 * L'interface et les moteurs de lecture sont des pages web locales (dossier assets/viewer),
 * affichées dans une WebView isolée. Le document choisi est servi à cette WebView par un
 * « serveur » interne à l'adresse https://appassets.androidplatform.net/doc/… :
 * aucune donnée ne quitte le téléphone, et l'app n'a pas la permission internet.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView

    /** Document affiché, ou null sur l'écran d'accueil. */
    private var currentUri: Uri? = null
    private var currentMime: String = ""
    private var loadCounter = 0

    private val pickDocument =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null) openDocument(uri)
        }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/doc/", DocumentPathHandler())
            .build()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(debuggable)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            settings.setSupportMultipleWindows(false)
            settings.javaScriptCanOpenWindowsAutomatically = false
            webViewClient = LocalOnlyClient()
            webChromeClient = WebChromeClient() // boîtes de dialogue (mot de passe PDF…)
            addJavascriptInterface(Bridge(), "OmniDocAndroid")
        }

        // Conteneur qui laisse la place aux barres système et au clavier.
        val root = FrameLayout(this)
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (currentUri != null) {
                    showHome()
                } else {
                    finish()
                }
            }
        })

        if (!handleIntent(intent)) showHome()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    /** Ouvre le fichier reçu par « Ouvrir avec » ou « Partager ». Renvoie false s'il n'y en a pas. */
    private fun handleIntent(intent: Intent?): Boolean {
        val uri: Uri? = when (intent?.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(
                intent, Intent.EXTRA_STREAM, Uri::class.java
            )
            else -> null
        }
        if (uri == null) return false
        openDocument(uri, intent?.type)
        return true
    }

    private fun showHome() {
        currentUri = null
        currentMime = ""
        webView.loadUrl("$BASE/assets/viewer/index.html")
    }

    private fun openDocument(uri: Uri, mimeHint: String? = null) {
        var name = uri.lastPathSegment ?: "document"
        var size = -1L
        try {
            contentResolver.query(
                uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null, null, null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) name = cursor.getString(nameIdx)
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) size = cursor.getLong(sizeIdx)
                }
            }
        } catch (e: Exception) {
            // Certaines apps ne donnent ni nom ni taille : on continue avec les valeurs par défaut.
        }

        currentUri = uri
        currentMime = contentResolver.getType(uri) ?: mimeHint ?: ""
        loadCounter++

        val page = Uri.parse("$BASE/assets/viewer/index.html").buildUpon()
            .appendQueryParameter("doc", "$BASE/doc/$loadCounter")
            .appendQueryParameter("name", name)
            .appendQueryParameter("mime", currentMime)
            .appendQueryParameter("size", size.toString())
            .build()
        webView.loadUrl(page.toString())
    }

    /** Sert le document courant à la WebView, sans le copier. */
    private inner class DocumentPathHandler : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            val uri = currentUri ?: return null
            if (path != loadCounter.toString()) return null
            return try {
                val stream = contentResolver.openInputStream(uri) ?: return null
                WebResourceResponse(
                    currentMime.ifEmpty { "application/octet-stream" },
                    null,
                    200,
                    "OK",
                    mapOf("Cache-Control" to "no-store"),
                    stream
                )
            } catch (e: Exception) {
                null
            }
        }
    }

    /** Ne laisse la WebView charger que les pages locales de l'app. */
    private inner class LocalOnlyClient : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest
        ): WebResourceResponse? {
            val response = assetLoader.shouldInterceptRequest(request.url)
            if (response != null) return response
            // Toute autre adresse (internet, fichiers…) est refusée.
            return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.host == HOST) return false
            // Lien externe dans un document : on le propose au navigateur du téléphone.
            if (url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto") {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                } catch (e: ActivityNotFoundException) {
                    // Aucune app pour ce lien : on ignore.
                }
            }
            return true
        }
    }

    /** Fonctions appelées par la page web (window.OmniDocAndroid). */
    private inner class Bridge {
        @JavascriptInterface
        fun openFile() = runOnUiThread { pickDocument.launch(arrayOf("*/*")) }

        @JavascriptInterface
        fun goHome() = runOnUiThread { showHome() }

        @JavascriptInterface
        fun isDarkTheme(): Boolean =
            (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES

        @JavascriptInterface
        fun openWithOtherApp() = runOnUiThread {
            val uri = currentUri ?: return@runOnUiThread
            val view = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, currentMime.ifEmpty { "*/*" })
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            try {
                startActivity(Intent.createChooser(view, getString(R.string.open_with)))
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(this@MainActivity, R.string.no_app, Toast.LENGTH_LONG).show()
            }
        }
    }

    companion object {
        private const val HOST = "appassets.androidplatform.net"
        private const val BASE = "https://$HOST"
    }
}
