package com.jay.zlinksound

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS side: src/audio/sounds.ts (all rules about when a sound may play live there). */
class ZLinkSoundModule : Module() {
  private var board: SoundBoard? = null
  private fun board(): SoundBoard =
    board ?: SoundBoard(appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()).also { board = it }

  override fun definition() = ModuleDefinition {
    Name("ZLinkSound")
    Function("load") { board().load() }
    Function("release") { board?.release() }
    Function("audible") { board().audible() }
    Function("onBluetooth") { board().onBluetooth() }
    Function("play") { name: String, volume: Double -> board().play(name, volume.toFloat()) }
    OnDestroy { board?.release(); board = null }
  }
}
