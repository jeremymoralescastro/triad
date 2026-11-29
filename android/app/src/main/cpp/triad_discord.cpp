// Discord "Listening to …" status on Android, through Discord's Social SDK.
// Kotlin (DiscordBridge.kt) calls these; everything runs on the app's main thread.
// Without signing in to anything: the SDK hands the status to the Discord app installed on the phone.
#define DISCORDPP_IMPLEMENTATION
#include "discordpp.h"

#include <android/log.h>
#include <jni.h>
#include <memory>
#include <string>

namespace {
std::shared_ptr<discordpp::Client> client;

std::string str(JNIEnv* env, jstring s) {
  if (!s) return {};
  const char* c = env->GetStringUTFChars(s, nullptr);
  std::string out = c ? c : "";
  if (c) env->ReleaseStringUTFChars(s, c);
  return out;
}
void log(const std::string& m) { __android_log_print(ANDROID_LOG_INFO, "TriadDiscord", "%s", m.c_str()); }
}  // namespace

extern "C" JNIEXPORT void JNICALL Java_dev_you_triad_DiscordBridge_nativeInit(JNIEnv*, jclass, jlong appId) {
  if (client) return;
  client = std::make_shared<discordpp::Client>();
  client->AddLogCallback([](std::string message, discordpp::LoggingSeverity) { log(message); }, discordpp::LoggingSeverity::Warning);
  client->SetApplicationId(static_cast<uint64_t>(appId));
  log("ready");
}

extern "C" JNIEXPORT void JNICALL Java_dev_you_triad_DiscordBridge_nativeUpdate(
    JNIEnv* env, jclass, jstring title, jstring artist, jstring album, jstring artwork, jlong startMs, jlong endMs) {
  if (!client) return;
  discordpp::Activity activity;
  activity.SetType(discordpp::ActivityTypes::Listening);
  activity.SetStatusDisplayType(discordpp::StatusDisplayTypes::Details);   // "Listening to <song>" in the member list
  const std::string t = str(env, title), a = str(env, artist), al = str(env, album), art = str(env, artwork);
  activity.SetDetails(t.substr(0, 120));
  if (!a.empty()) activity.SetState(a.substr(0, 120));
  if (!art.empty()) {
    discordpp::ActivityAssets assets;
    assets.SetLargeImage(art);
    if (!al.empty()) assets.SetLargeText(al.substr(0, 120));
    activity.SetAssets(assets);
  }
  if (startMs > 0) {
    discordpp::ActivityTimestamps ts;
    ts.SetStart(static_cast<uint64_t>(startMs));
    if (endMs > startMs) ts.SetEnd(static_cast<uint64_t>(endMs));
    activity.SetTimestamps(ts);
  }
  client->UpdateRichPresence(std::move(activity), [](discordpp::ClientResult result) {
    if (!result.Successful()) log("status update failed: " + result.Error());
  });
}

extern "C" JNIEXPORT void JNICALL Java_dev_you_triad_DiscordBridge_nativeClear(JNIEnv*, jclass) {
  if (client) client->ClearRichPresence();
}

extern "C" JNIEXPORT void JNICALL Java_dev_you_triad_DiscordBridge_nativeTick(JNIEnv*, jclass) {
  discordpp::RunCallbacks();
}
