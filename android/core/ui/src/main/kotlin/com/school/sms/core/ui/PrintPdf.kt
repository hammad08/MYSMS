package com.school.sms.core.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import java.io.FileOutputStream
import java.io.IOException

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

/** Opens Android's print screen for a finished A4 [pdf]. "Save as PDF" is offered there too. */
fun Context.printPdf(name: String, pdf: ByteArray) {
    val manager = activity()?.getSystemService(PrintManager::class.java) ?: return
    manager.print(name, PdfToPrint(name, pdf), PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build())
}

private class PdfToPrint(private val name: String, private val pdf: ByteArray) : PrintDocumentAdapter() {
    override fun onLayout(old: PrintAttributes?, new: PrintAttributes, cancel: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?) =
        callback.onLayoutFinished(PrintDocumentInfo.Builder("$name.pdf").setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), old != new)

    override fun onWrite(pages: Array<PageRange>, destination: ParcelFileDescriptor, cancel: CancellationSignal, callback: WriteResultCallback) = try {
        FileOutputStream(destination.fileDescriptor).use { it.write(pdf) }
        callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
    } catch (e: IOException) {
        callback.onWriteFailed(e.message)
    }
}
