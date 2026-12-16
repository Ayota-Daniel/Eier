/**
 * Config plugin de diagnostic (M4R) : n’agit que si EIER_STATE_DIAG=1 au moment du prebuild.
 * Il journalise (logcat, étiquette « EierState ») la taille de l’état Android sauvegardé
 * à la mise en arrière-plan, sa répartition par clé et par classe d’état de vue, et le
 * nombre de vues montées (et son évolution pendant 40 s après le lancement).
 * Il ne modifie ni ne supprime rien de l’état sauvegardé.
 *   EIER_STATE_DIAG=1 npm run build:apk
 *   adb logcat -s EierState
 */
const { withMainActivity } = require('expo/config-plugins');

const MARKER = '// eier-state-diagnostics';

const CODE = `
  ${MARKER}
  private val eierHandler = android.os.Handler(android.os.Looper.getMainLooper())
  private var eierViews = -1

  private fun eierCount(view: android.view.View): Int =
    if (view is android.view.ViewGroup) 1 + (0 until view.childCount).sumOf { eierCount(view.getChildAt(it)) } else 1

  // Pendant 40 s après le lancement : nombre de vues montées dès qu’il change, en ms depuis le démarrage du processus.
  override fun onPostCreate(savedInstanceState: Bundle?) {
    super.onPostCreate(savedInstanceState)
    val until = android.os.SystemClock.elapsedRealtime() + 40_000
    val tick = object : Runnable {
      override fun run() {
        val views = eierCount(window.decorView)
        if (views != eierViews) {
          eierViews = views
          val since = android.os.SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime()
          android.util.Log.i("EierState", "mounted views=" + views + " t=" + since + "ms")
        }
        if (android.os.SystemClock.elapsedRealtime() < until) eierHandler.postDelayed(this, 200)
      }
    }
    eierHandler.post(tick)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    try {
      fun size(bundle: Bundle): Int {
        val parcel = android.os.Parcel.obtain()
        parcel.writeBundle(bundle)
        val n = parcel.dataSize()
        parcel.recycle()
        return n
      }
      android.util.Log.i("EierState", "total=" + size(outState) + " views=" + eierCount(window.decorView))
      for (key in outState.keySet()) {
        val only = Bundle(outState).apply { keySet().retainAll(setOf(key)) }
        android.util.Log.i("EierState", "key " + key + "=" + size(only))
      }
      val views = outState.getBundle("android:viewHierarchyState")?.getSparseParcelableArray<android.os.Parcelable>("android:views")
      if (views != null) {
        val byClass = HashMap<String, Int>()
        for (i in 0 until views.size()) {
          val name = views.valueAt(i)?.javaClass?.name ?: "null"
          byClass[name] = (byClass[name] ?: 0) + 1
        }
        android.util.Log.i("EierState", "viewStates=" + views.size() + " " + byClass)
      }
    } catch (error: Throwable) {
      android.util.Log.w("EierState", "diagnostic impossible", error)
    }
  }
`;

module.exports = function withStateDiagnostics(config) {
  if (process.env.EIER_STATE_DIAG !== '1') return config;
  return withMainActivity(config, (cfg) => {
    const source = cfg.modResults.contents;
    if (!source.includes(MARKER)) {
      cfg.modResults.contents = source.replace(/\n\s*\/\*\*\n\s*\* Returns the name of the main component/, (match) => `${CODE}${match}`);
      if (!cfg.modResults.contents.includes(MARKER)) throw new Error('withStateDiagnostics : point d’insertion introuvable dans MainActivity.');
    }
    return cfg;
  });
};
