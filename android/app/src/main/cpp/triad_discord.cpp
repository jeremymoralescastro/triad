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
/** at most n bytes, never cutting a character in half (Discord rejects broken UTF-8) */
std::string cut(const std::string& s, size_t n = 120) {
  if (s.size() <= n) return s;
  size_t i = n;
  while (i > 0 && (static_cast<unsigned char>(s[i]) & 0xC0) == 0x80) --i;
  return s.substr(0, i);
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
    JNIEnv* env, jclass, jstring title, jstring artist, jstring album, jstring artwork, jstring party, jlong startMs, jlong endMs) {
  if (!client) return;
  discordpp::Activity activity;
  activity.SetType(discordpp::ActivityTypes::Listening);
  activity.SetName("Triad");                                        // "Listening to Triad" (without it Discord says "Game")
  activity.SetStatusDisplayType(discordpp::StatusDisplayTypes::Details);   // "Listening to <song>" in the member list
  const std::string t = str(env, title), a = str(env, artist), al = str(env, album), art = str(env, artwork), p = str(env, party);
  activity.SetDetails(cut(t));
  std::string state = a.empty() ? "Unknown artist" : a;
  if (!p.empty()) state += " \xC2\xB7 " + p;                     // "Artist · with Alice"
  activity.SetState(cut(state));
  if (!art.empty()) {
    discordpp::ActivityAssets assets;
    assets.SetLargeImage(art);
    const std::string text = !p.empty() ? "Listening " + p + " on Triad" : (!al.empty() ? al : t);
    assets.SetLargeText(cut(text));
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
