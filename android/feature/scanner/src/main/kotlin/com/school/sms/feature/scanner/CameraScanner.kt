package com.school.sms.feature.scanner

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.util.Size
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.school.sms.core.ui.components.HeaderButton
import java.util.concurrent.Executors

/** Asks for the camera, shows its picture and beeps for every new QR code. The codes are read on the phone, without internet. */
@Composable
fun CameraScanner(onCode: (String) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    fun allowed() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var granted by remember { mutableStateOf(allowed()) }
    var refused by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it; refused = !it }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }
    LifecycleResumeEffect(Unit) { // back from the settings of the phone
        granted = allowed()
        onPauseOrDispose { }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        if (granted) {
            Camera(onCode)
        } else if (refused) {
            Column(Modifier.padding(24.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                Text(stringResource(R.string.camera_needed), color = Color.White, style = MaterialTheme.typography.bodyLarge)
                HeaderButton({ context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }) {
                    Text(stringResource(R.string.camera_settings), style = MaterialTheme.typography.titleSmall)
                }
            }
        }
    }
}

@OptIn(ExperimentalGetImage::class)
@Composable
private fun Camera(onCode: (String) -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val view = remember { PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    val current by rememberUpdatedState(onCode)
    var failed by remember { mutableStateOf(false) }

    DisposableEffect(owner) {
        val worker = Executors.newSingleThreadExecutor()
        val reader = BarcodeScanning.getClient(BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build())
        val beep = try { ToneGenerator(AudioManager.STREAM_MUSIC, 80) } catch (_: RuntimeException) { null } // some phones have none to spare
        val filter = CardFilter()
        val preview = Preview.Builder().build().apply { surfaceProvider = view.surfaceProvider }
        val analysis = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            // The code on a card is dense; the usual 640 x 480 is too coarse for it.
            .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build())
            .build()
        var closed = false
        analysis.setAnalyzer(worker) { frame ->
            val image = frame.image
            if (image == null) frame.close()
            else reader.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
                .addOnSuccessListener { codes ->
                    val text = codes.firstNotNullOfOrNull { it.rawValue }
                    if (!closed && text != null && filter.isNew(text, SystemClock.elapsedRealtime())) {
                        beep?.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
                        current(text)
                    }
                }
                .addOnCompleteListener { frame.close() }
        }
        val starting = ProcessCameraProvider.getInstance(context)
        starting.addListener({
            if (!closed) {
                try {
                    val cameras = starting.get()
                    val side = if (cameras.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
                    cameras.bindToLifecycle(owner, side, preview, analysis)
                } catch (_: Exception) { // no camera, or another app holds it
                    failed = true
                }
            }
        }, ContextCompat.getMainExecutor(context))
        onDispose {
            closed = true
            if (starting.isDone) try { starting.get().unbind(preview, analysis) } catch (_: Exception) { }
            analysis.clearAnalyzer()
            reader.close()
            worker.shutdown()
            beep?.release()
        }
    }

    if (failed) {
        Text(stringResource(R.string.camera_failed), Modifier.padding(24.dp), color = Color.White, style = MaterialTheme.typography.bodyLarge)
    } else {
        AndroidView({ view }, Modifier.fillMaxSize())
        Frame()
    }
}

/** Four corners that show where to hold the card. */
@Composable
fun Frame() = Canvas(Modifier.padding(16.dp).sizeIn(maxWidth = 210.dp, maxHeight = 210.dp).aspectRatio(1f)) {
    val arm = size.width * 0.22f
    for (x in listOf(0f, size.width)) for (y in listOf(0f, size.height)) {
        drawLine(Color.White, Offset(x, y), Offset(if (x == 0f) arm else x - arm, y), 5.dp.toPx(), StrokeCap.Round)
        drawLine(Color.White, Offset(x, y), Offset(x, if (y == 0f) arm else y - arm), 5.dp.toPx(), StrokeCap.Round)
    }
}
