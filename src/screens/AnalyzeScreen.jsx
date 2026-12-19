
import React, { useState } from "react";
import { Upload, Play, Sparkles, AlertCircle, Lock, Camera } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../context/AuthContext";
import { extractPoseSequenceFromVideo, captureFrameDataUrl, LM } from "../lib/poseEstimation";
import { evaluatePoseSequence } from "../data/biomechanics";
import PhasePicker from "../components/PhasePicker";
import { buildManualBall } from "../lib/manualBall";
import { DAILY_LIMITS, SHOT_TYPES, needsQuotaReset } from "../data/limits";
import { issuesFromGeminiIncorrect } from "../lib/priorityEngine";
import { runCoachingLoop } from "../lib/coachSession";
import { safeFileName } from "../lib/safeFileName";
import { analyzeBallLine } from "../lib/ballTracking";
import { detectBallInVideo } from "../lib/ballDetector";
import { sampleFramesForAI, sampleFramesAt } from "../lib/frameSampler";
import CoachResultScreen from "./CoachResultScreen";
import { C, GlassCard, SolidButton, AdSlot, Pill, InfoHint, SettingsCard } from "../components/ui";

export default function AnalyzeScreen({ isPaid, onPlanReady, setTab }) {
  const { user, profile, refreshProfile } = useAuth();
  const [started, setStarted] = useState(false);
  const [category, setCategory] = useState("batting");
  const [handedness, setHandedness] = useState("right");
  const [shotType, setShotType] = useState(SHOT_TYPES.batting[0]);
  const [file, setFile] = useState(null);
  const [videoThumb, setVideoThumb] = useState(null);
  const [videoThumbAspect, setVideoThumbAspect] = useState(null);
  const [videoThumbNeutral, setVideoThumbNeutral] = useState(null);
  const [stanceThumb, setStanceThumb] = useState(null);
  const [stanceThumbAspect, setStanceThumbAspect] = useState(null);
  const [stanceThumbNeutral, setStanceThumbNeutral] = useState(null);
  const [followThroughThumb, setFollowThroughThumb] = useState(null);
  const [followThroughThumbAspect, setFollowThroughThumbAspect] = useState(null);
  const [followThroughThumbNeutral, setFollowThroughThumbNeutral] = useState(null);
  const [result, setResult] = useState(null);
  const [step, setStep] = useState("");
  const [picker, setPicker] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showResultAd, setShowResultAd] = useState(false);
  const [useGemini, setUseGemini] = useState(false);
  const [annotatedVideoUrl, setAnnotatedVideoUrl] = useState(null);
  const [ballTrack, setBallTrack] = useState(null);

  const planTier = profile?.plan_tier ?? "free";
  const isProUser = ["pro_99", "video_499", "special_coach"].includes(planTier);
  const isFree = planTier === "free";
  const isAcademyLinked = !!profile?.academy_id;
  const heavyAds = isFree && !isAcademyLinked;

  const usedToday = needsQuotaReset(profile) ? 0 : (profile?.videos_analyzed_today ?? 0);
  const limit = DAILY_LIMITS[planTier] ?? DAILY_LIMITS.free;
  const quotaLeft = Math.max(0, limit - usedToday);
  const quotaHit = quotaLeft <= 0;

  const changeCategory = (c) => {
    setCategory(c);
    setShotType(SHOT_TYPES[c][0]);
    setResult(null);
  };

  const handleFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setResult(null);
    if (annotatedVideoUrl) URL.revokeObjectURL(annotatedVideoUrl);
    setAnnotatedVideoUrl(null);
    setError(null);
    setBallTrack(null);
    setVideoThumb(null);
    setVideoThumbAspect(null);
    setVideoThumbNeutral(null);
    setStanceThumb(null);
    setStanceThumbAspect(null);
    setStanceThumbNeutral(null);
    setFollowThroughThumb(null);
    setFollowThroughThumbAspect(null);
    setFollowThroughThumbNeutral(null);

    try {
      const url = URL.createObjectURL(f);
      const videoEl = document.createElement("video");
      videoEl.src = url;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.addEventListener("loadeddata", () => {
        videoEl.currentTime = Math.min(1, (videoEl.duration || 2) * 0.3);
      });
      videoEl.addEventListener("seeked", () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = videoEl.videoWidth;
          canvas.height = videoEl.videoHeight;
          canvas.getContext("2d").drawImage(videoEl, 0, 0);
          setVideoThumb(canvas.toDataURL("image/jpeg", 0.85));
          setVideoThumbAspect(videoEl.videoWidth / videoEl.videoHeight);
        } catch {
          // Hero image optional hai.
        }
        URL.revokeObjectURL(url);
      });
    } catch {
      // Unsupported browser/video format.
    }
  };

  const bumpQuota = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const newCount = needsQuotaReset(profile) ? 1 : (profile?.videos_analyzed_today ?? 0) + 1;
    await supabase
      .from("profiles")
      .update({ videos_analyzed_today: newCount, videos_quota_reset_at: today })
      .eq("id", user.id);
    await refreshProfile();
  };

  const analyze = async () => {
    if (!file || !user || quotaHit) return;

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      setStep("Video upload ho raha hai...");
      const path = `${user.id}/${Date.now()}-${safeFileName(file.name)}`;

      const { error: uploadError } = await supabase.storage
        .from("videos")
        .upload(path, file, { contentType: file.type || "video/mp4" });

      if (uploadError) throw uploadError;

      const { data: videoRow, error: videoError } = await supabase
        .from("videos")
        .insert({ user_id: user.id, storage_path: path, category, shot_type: shotType })
        .select()
        .single();

      if (videoError) throw videoError;

      let r;
      let analysisRow;
      let geminiJson = null;
      let geminiHints = null;

      // Manual ball data ko picker ke baad yahin store kiya jayega.
      let manualBall = null;
      let ballChoice = null; // user ne line + length chuni (2 tap)
      let pickedShots = null;

      if (isProUser && useGemini) {
        setStep("Video ke khaas frames AI ko bheje ja rahe hain...");
        let aiFrames = null;

        try {
          aiFrames = await sampleFramesForAI(file, { count: 12 });
        } catch {
          // Storage video fallback use hoga.
        }

        setStep("Gemini AI frames dekh raha hai...");

        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;

        const postJson = async (endpoint, body) => {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          });

          const raw = await res.text();
          let out;

          try {
            out = JSON.parse(raw);
          } catch {
            throw new Error(
              `Server ne jawab nahi diya (timeout ya crash). Dobara try karo. [${res.status}] ${raw.slice(0, 80)}`
            );
          }

          if (!res.ok) throw new Error(out.error || "Gemini analysis fail ho gayi.");
          return out;
        };

        let json = null;

        try {
          if (["pro_99", "video_499", "special_coach"].includes(planTier) && aiFrames) {
            const timing = await postJson("/api/analyze-phases", {
              mode: "timing",
              frames: aiFrames,
              category,
              shotType,
              handedness,
            });

            json = {
              ...timing,
              category,
              correct: [],
              incorrect: [],
              fixes: [],
              score: null,
            };

            try {
              const mid = typeof timing.contactSec === "number" ? timing.contactSec : null;

              if (mid != null) {
                const from = Math.max(0, mid - 1.3);
                const times = Array.from({ length: 12 }, (_, i) => from + i * 0.22);
                const dense = await sampleFramesAt(file, times, { width: 384, quality: 0.6 });

                const fine = await postJson("/api/analyze-phases", {
                  mode: "refine",
                  ticket: timing.ticket,
                  frames: dense,
                  category,
                  shotType,
                  handedness,
                });

                if (
                  [fine.stanceSec, fine.contactSec, fine.followThroughSec].every((x) => typeof x === "number") &&
                  fine.stanceSec < fine.contactSec &&
                  fine.contactSec < fine.followThroughSec
                ) {
                  json.stanceSec = timing.stanceSec = fine.stanceSec;
                  json.contactSec = timing.contactSec = fine.contactSec;
                  json.followThroughSec = timing.followThroughSec = fine.followThroughSec;
                }
              }
            } catch {
              // Pehla timing estimate rakho.
            }

            try {
              if (
                [timing.stanceSec, timing.contactSec, timing.followThroughSec].every((x) => typeof x === "number") &&
                timing.stanceSec < timing.contactSec &&
                timing.contactSec < timing.followThroughSec
              ) {
                const from = Math.max(0, timing.stanceSec - 0.15);
                const to = timing.followThroughSec + 0.2;
                const n = 14;
                const times = Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
                const dense2 = await sampleFramesAt(file, times, { width: 384, quality: 0.6 });

                const fine2 = await postJson("/api/analyze-phases", {
                  mode: "refine",
                  ticket: timing.ticket,
                  frames: dense2,
                  category,
                  shotType,
                  handedness,
                });

                if (
                  [fine2.stanceSec, fine2.contactSec, fine2.followThroughSec].every((x) => typeof x === "number") &&
                  fine2.stanceSec < fine2.contactSec &&
                  fine2.contactSec < fine2.followThroughSec
                ) {
                  json.stanceSec = timing.stanceSec = fine2.stanceSec;
                  json.contactSec = timing.contactSec = fine2.contactSec;
                  json.followThroughSec = timing.followThroughSec = fine2.followThroughSec;
                }
              }
            } catch {
              // Previous estimate use karo.
            }

            const defs = [
              ["stance", timing.stanceSec],
              ["impact", timing.contactSec],
              ["followThrough", timing.followThroughSec],
            ];

            if (
              planTier !== "pro_99" &&
              defs.every(([, t]) => typeof t === "number") &&
              timing.stanceSec < timing.contactSec &&
              timing.contactSec < timing.followThroughSec
            ) {
              setStep("Stance, impact aur follow-through alag-alag check ho rahe hain...");

              const results = await Promise.all(
                defs.map(async ([ph, t]) => {
                  try {
                    const fr = await sampleFramesAt(
                      file,
                      [t - 0.2, t - 0.07, t + 0.07, t + 0.2],
                      { width: 512, quality: 0.6 }
                    );

                    return await postJson("/api/analyze-phases", {
                      mode: "phase",
                      ticket: timing.ticket,
                      phase: ph,
                      frames: fr,
                      category,
                      shotType,
                      handedness,
                    });
                  } catch {
                    return null;
                  }
                })
              );

              const ok = results.filter(Boolean);
              json.correct = ok.flatMap((item) => item.correct || []);
              json.incorrect = ok.flatMap((item) => item.incorrect || []);
              json.fixes = ok.flatMap((item) => item.fixes || []);

              const scores = ok.map((item) => item.score).filter((x) => x > 0);
              json.score = scores.length
                ? Math.round(scores.reduce((x, y) => x + y, 0) / scores.length)
                : null;

              json.phaseText = ok.length > 0;
            }
          } else {
            json = await postJson(
              "/api/analyze-video-gemini",
              aiFrames
                ? { frames: aiFrames, category, shotType, handedness }
                : { storagePath: path, category, shotType, handedness }
            );
          }
        } catch (aiErr) {
          if (!["pro_99", "video_499", "special_coach"].includes(planTier)) throw aiErr;
          json = null;
          setStep("AI abhi busy hai — tum khud exact frame chuno...");
        }

        geminiJson = json;

        const hs = json
          ? [json.stanceSec, json.contactSec, json.followThroughSec]
          : [];

        if (
          hs.every((x) => typeof x === "number") &&
          hs[0] < hs[1] &&
          hs[1] < hs[2]
        ) {
          geminiHints = {
            stanceSec: hs[0],
            contactSec: hs[1],
            followThroughSec: hs[2],
          };
        }
      }

      // Gemini-only result save. Manual ball track ko yahan bhi preserve karna zaroori hai.
      const saveGeminiOnly = async () => {
        const json = geminiJson;

        r = {
          category: json.category || category,
          score: json.score,
          correct: json.correct || [],
          incorrect: json.incorrect || [],
          confidence:
            json.confidence === "high"
              ? "high"
              : json.confidence === "medium"
                ? "medium"
                : "low",
        };

        // FIX: Gemini-only route mein bhi manually selected ball line attach karo.
        if (manualBall) {
          r.ballTrack = manualBall;
          r.pitchTrack = manualBall.trajectory?.points || [];
          r.analysisFrames = [];
          setBallTrack(manualBall);
        }

        r.issues = issuesFromGeminiIncorrect(r.incorrect, r.category);

        const { data: inserted, error: insertError } = await supabase
          .from("analyses")
          .insert({
            video_id: videoRow.id,
            user_id: user.id,
            category: r.category,
            score: Math.max(0, Math.min(100, Math.round(Number(r.score) || 0))),
            correct_points: r.correct,
            incorrect_points: r.incorrect,
            issues: r.issues,
            pose_keypoints: { cameraAngleDetected: json.cameraAngleDetected },
            model_version: "gemini",
          })
          .select()
          .single();

        if (insertError) throw new Error(`Analysis save nahi hua: ${insertError.message}`);
        analysisRow = inserted;
      };

      // User exact stance / impact / follow-through frame confirm karta hai.
      if (!analysisRow && isProUser) {
        const picked = await new Promise((resolve) =>
          setPicker({ initial: geminiHints, resolve })
        );

        setPicker(null);

        if (picked) {
          geminiHints = {
            stanceSec: picked.stanceSec,
            contactSec: picked.contactSec,
            followThroughSec: picked.followThroughSec,
          };

          pickedShots = picked.shots || null;

          ballChoice = picked.ballChoice || null;

          if (picked.ball) {
            manualBall = buildManualBall(
              picked.ball.release,
              picked.ball.bounce,
              picked.ball.end,
              picked.ball.afterHit || null,
              { six: !!picked.ball.six, mids: picked.ball.mids || [] }
            );
          }

          setStep(
            manualBall
              ? "Ball ki laal line mil gayi ✓ — analyze ho raha hai..."
              : ballChoice
                ? "Line + length mil gayi ✓ — analyze ho raha hai..."
                : "Analyze ho raha hai..."
          );
        }

        if (geminiJson && picked) {
          geminiJson.stanceSec = picked.stanceSec;
          geminiJson.contactSec = picked.contactSec;
          geminiJson.followThroughSec = picked.followThroughSec;
        }
      }

      if (geminiJson && !geminiHints) {
        await saveGeminiOnly();
      }

      if (!analysisRow) {
        setStep(
          geminiHints
            ? "Gemini ke bataye exact moments par pose measure ho raha hai..."
            : "Poori shot ke 10 frames check kar raha hai..."
        );

        const durationHint = file?.size > 30 * 1024 * 1024 ? 24 : 32;
        const frames = await extractPoseSequenceFromVideo(
          file,
          durationHint,
          geminiHints,
          category
        );

        if (geminiJson && (!frames || frames.length === 0)) {
          await saveGeminiOnly();
        } else {
          if (!frames || frames.length === 0) {
            throw new Error(
              "Video me poora body clearly nahi dikha. Achhi lighting me, poora body frame me rakh ke dubara try karo."
            );
          }

          setStep("Ball, pitch lane aur movement track kar raha hai...");

          let trackedBall = {
            points: [],
            trajectory: {
              bounceIndex: -1,
              bouncePoint: null,
              points: [],
              curvePoints: [],
            },
            speed: null,
            confidence: "low",
          };

          if (manualBall) {
            trackedBall = manualBall;
          } else if (["video_499", "special_coach"].includes(planTier) && !ballChoice) {
            try {
              trackedBall = await detectBallInVideo(file, {
                onProgress: (p) => setStep(`Ball frame-by-frame track ho rahi hai... ${p}%`),
              });
            } catch {
              // Ball track unavailable.
            }
          }

          setBallTrack(trackedBall);
          setStep("Cricket coaching rules laga raha hai...");

          r = evaluatePoseSequence(frames, category, handedness, geminiHints);
          r.analysisFrames = frames;
          r.ballTrack = trackedBall;
          r.pitchTrack = trackedBall?.trajectory?.points || [];

          // Ball line / length / swing analysis.
          if (r.skeletonLandmarks) {
            const hipL = r.skeletonLandmarks[LM.LEFT_HIP];
            const hipR = r.skeletonLandmarks[LM.RIGHT_HIP];
            const ankleL = r.skeletonLandmarks[LM.LEFT_ANKLE];
            const ankleR = r.skeletonLandmarks[LM.RIGHT_ANKLE];

            const batsmanX = hipL && hipR ? (hipL.x + hipR.x) / 2 : null;
            const feetY = ankleL && ankleR ? (ankleL.y + ankleR.y) / 2 : null;

            r.ballLine = analyzeBallLine(
              trackedBall?.trajectory,
              batsmanX,
              feetY
            );
          }

          // ₹99 Gemini phase feedback.
          if (geminiJson?.phaseText) {
            const fixes = (geminiJson.fixes || []).map((x) => `Sudhaar: ${x}`);

            r.correct = [...(r.correct || []), ...(geminiJson.correct || [])];
            r.incorrect = [
              ...(r.incorrect || []),
              ...(geminiJson.incorrect || []),
              ...fixes,
            ];

            r.issues = [
              ...(r.issues || []),
              ...issuesFromGeminiIncorrect(geminiJson.incorrect || [], category),
            ].sort((a, b) => b.severity - a.severity);

            if (geminiJson.score != null) {
              r.score = Math.round(r.score * 0.5 + geminiJson.score * 0.5);
            }
          }

          // ₹499+ Gemini reference comparison.
          if (geminiJson?.referenceUsed) {
            const fixes = (geminiJson.fixes || []).map((x) => `Sudhaar: ${x}`);

            r.correct = geminiJson.correct?.length
              ? geminiJson.correct
              : r.correct;

            r.incorrect = [...(geminiJson.incorrect || []), ...fixes];
            r.issues = issuesFromGeminiIncorrect(geminiJson.incorrect || [], category);
            r.score = Math.max(
              0,
              Math.min(100, Math.round(Number(geminiJson.score) || r.score))
            );
            r.referenceUsed = true;
          }

          const captureAligned = async (atSeconds, landmarks) => {
            if (atSeconds == null) return null;

            try {
              const c = await captureFrameDataUrl(file, atSeconds, landmarks);
              return {
                dataUrl: c.dataUrl,
                aspect: c.width / c.height,
                neutral: c.neutralColor,
              };
            } catch {
              return null;
            }
          };

          const nearestLm = (t) => {
            if (t == null || !frames?.length) return null;

            let best = frames[0];
            for (const f of frames) {
              if (Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
            }
            return best.landmarks;
          };

          const tStance = geminiHints?.stanceSec ?? r.stanceSkeleton?.atSeconds ?? null;
          const tImpact = geminiHints?.contactSec ?? r.skeletonAtSeconds ?? null;
          const tFollow = geminiHints?.followThroughSec ?? r.followThroughSkeleton?.atSeconds ?? null;

          const pickShot = async (shot, t, lm) =>
            shot
              ? { dataUrl: shot.dataUrl, aspect: shot.aspect, neutral: "#5B6472" }
              : await captureAligned(t, lm);

          const midShot = await pickShot(
            pickedShots?.impact,
            tImpact,
            r.skeletonLandmarks || nearestLm(tImpact)
          );

          if (midShot) {
            setVideoThumb(midShot.dataUrl);
            setVideoThumbAspect(midShot.aspect);
            setVideoThumbNeutral(midShot.neutral);
          }

          const stanceShot = await pickShot(
            pickedShots?.stance,
            tStance,
            r.stanceSkeleton?.landmarks || nearestLm(tStance)
          );

          if (stanceShot) {
            setStanceThumb(stanceShot.dataUrl);
            setStanceThumbAspect(stanceShot.aspect);
            setStanceThumbNeutral(stanceShot.neutral);
          }

          const ftShot = await pickShot(
            pickedShots?.followThrough,
            tFollow,
            r.followThroughSkeleton?.landmarks || nearestLm(tFollow)
          );

          if (ftShot) {
            setFollowThroughThumb(ftShot.dataUrl);
            setFollowThroughThumbAspect(ftShot.aspect);
            setFollowThroughThumbNeutral(ftShot.neutral);
          }

          const { data: inserted, error: insertError } = await supabase
            .from("analyses")
            .insert({
              video_id: videoRow.id,
              user_id: user.id,
              category: r.category,
              score: Math.max(0, Math.min(100, Math.round(Number(r.score) || 0))),
              correct_points: r.correct,
              incorrect_points: r.incorrect,
              issues: r.issues || [],
              pose_keypoints: {
                angles: r.angles,
                reference: r.referenceUsed || null,
              },
              model_version: geminiHints
                ? "gemini-timing+mediapipe"
                : "pose-rules-v1",
            })
            .select()
            .single();

          if (insertError) {
            throw new Error(`Analysis save nahi hua: ${insertError.message}`);
          }

          analysisRow = inserted;
        }
      }

      await bumpQuota();

      const coaching = await runCoachingLoop({
        supabase,
        user,
        category,
        analysisId: analysisRow.id,
        evalResult: r,
      });

      coaching.analysisFile = file;
      coaching.analysisFrames = r.analysisFrames || [];
      coaching.ballTrack = r.ballTrack || null;
      coaching.ballChoice = ballChoice || null;
      coaching.phaseDetection = r.phaseDetection || null;
      coaching.videoCreditPlan = planTier;

      setResult(coaching);
      setShowResultAd(heavyAds);
    } catch (err) {
      setError(err.message || "Kuch galat ho gaya, dubara try karo.");
    } finally {
      setLoading(false);
      setStep("");
    }
  };

  return (
    <>
      {picker && file && (
        <PhasePicker
          file={file}
          initial={picker.initial}
          handedness={handedness}
          onConfirm={(h) => picker.resolve(h)}
          onSkip={() => picker.resolve(null)}
        />
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: C.text, fontFamily: "'Plus Jakarta Sans', sans-serif" }}
          >
            Analyze
          </h2>

          <span
            className="shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-full"
            style={{
              color: quotaHit ? C.red : C.muted,
              background: "rgba(255,255,255,0.04)",
            }}
          >
            {usedToday}/{limit}
          </span>
        </div>

        <p className="text-xs -mt-2" style={{ color: C.muted }}>
          Ek shot select karo, video daalo, AI dekhega kya sahi kya galat hai
        </p>

        <InfoHint icon={Camera}>
          Side-on (square-leg) se shoot karo — samne/peeche se angle galat measure ho sakta hai.
        </InfoHint>

        {quotaHit ? (
          <GlassCard className="p-6 text-center">
            <Lock className="mx-auto mb-2" size={20} style={{ color: C.gold }} />
            <div className="text-sm font-semibold" style={{ color: C.text }}>
              Aaj ka free limit khatam
            </div>
            <div className="text-xs mt-1" style={{ color: C.muted }}>
              Kal wapas try karo, ya upgrade karke aur zyada analyses paao.
            </div>
            <SolidButton tone="gold" className="mt-4" onClick={() => setTab("pricing")}>
              Upgrade Karo
            </SolidButton>
          </GlassCard>
        ) : !started ? (
          <div className="flex flex-col items-center text-center py-10 gap-5">
            <div
              className="w-16 h-16 rounded-full flex items-center justify-center"
              style={{ background: "rgba(16,185,129,0.12)" }}
            >
              <Play size={26} style={{ color: C.green }} className="ml-1" />
            </div>

            <div>
              <div className="text-base font-bold" style={{ color: C.text }}>
                Naya session shuru karo
              </div>
              <div className="text-xs mt-1 max-w-[240px]" style={{ color: C.muted }}>
                Shot select karo, video daalo, AI turant dekhega
              </div>
            </div>

            <button
              onClick={() => setStarted(true)}
              className="px-8 py-4 rounded-2xl font-bold text-sm active:scale-95 transition-transform shadow-lg"
              style={{ background: C.green, color: "#06110B" }}
            >
              Analysis Shuru Karo
            </button>
          </div>
        ) : (
          <>
            <SettingsCard>
              <div className="flex gap-2">
                {["batting", "bowling", "fielding"].map((c) => (
                  <Pill
                    key={c}
                    active={category === c}
                    onClick={() => changeCategory(c)}
                  >
                    {c[0].toUpperCase() + c.slice(1)}
                  </Pill>
                ))}
              </div>

              <div>
                <select
                  value={shotType}
                  onChange={(e) => setShotType(e.target.value)}
                  className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    background: "rgba(0,0,0,0.3)",
                    border: `1px solid ${C.border}`,
                    color: C.text,
                  }}
                >
                  {SHOT_TYPES[category].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>

                {isFree && (
                  <p className="text-[10px] mt-1.5" style={{ color: C.muted }}>
                    Free me limited local analysis available hai —{" "}
                    <button
                      onClick={() => setTab("pricing")}
                      style={{ color: C.gold, fontWeight: 600 }}
                    >
                      upgrade karo
                    </button>
                  </p>
                )}
              </div>

              <div className="flex gap-2">
                <Pill
                  active={handedness === "right"}
                  onClick={() => setHandedness("right")}
                >
                  Right-handed
                </Pill>
                <Pill
                  active={handedness === "left"}
                  onClick={() => setHandedness("left")}
                >
                  Left-handed
                </Pill>
              </div>

              {isProUser && (
                <button
                  onClick={() => setUseGemini((v) => !v)}
                  className="w-full flex items-center justify-between"
                >
                  <div className="text-left">
                    <div className="text-sm font-semibold" style={{ color: C.text }}>
                      Pro Deep Scan
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: C.muted }}>
                      Kisi bhi camera angle se, sabse accurate
                    </div>
                  </div>

                  <div
                    className="w-11 h-6 rounded-full flex items-center px-0.5 shrink-0"
                    style={{ background: useGemini ? C.gold : C.border }}
                  >
                    <div
                      className="w-5 h-5 rounded-full bg-white transition-transform"
                      style={{
                        transform: useGemini ? "translateX(20px)" : "translateX(0)",
                      }}
                    />
                  </div>
                </button>
              )}
            </SettingsCard>

            {heavyAds && <AdSlot label="Sponsored" />}

            <label
              className="block rounded-2xl p-6 text-center cursor-pointer"
              style={{
                border: `1.5px dashed ${C.border}`,
                background: "rgba(255,255,255,0.02)",
              }}
            >
              <input
                type="file"
                accept="video/*"
                className="hidden"
                onChange={handleFile}
              />

              <Upload
                size={22}
                className="mx-auto mb-2"
                style={{ color: file ? C.green : C.muted }}
              />

              <div className="text-sm font-semibold" style={{ color: C.text }}>
                {file ? file.name : `${shotType} video select karo`}
              </div>

              <div className="text-xs mt-1" style={{ color: C.muted }}>
                10-15 sec, poora body frame me • side-on best
              </div>
            </label>

            {heavyAds && <AdSlot label="Sponsored" />}

            <SolidButton disabled={!file || loading} onClick={analyze} tone="green">
              {loading ? (
                <Sparkles size={16} className="animate-pulse" />
              ) : (
                <Play size={16} />
              )}
              {loading ? (step || "Analyze ho raha hai...") : "Analyze Karo"}
            </SolidButton>

            <div className="text-center" style={{ fontSize: 10, color: C.muted }}>
              build: ball-on-ball-v2
            </div>
          </>
        )}

        {error && (
          <div
            className="flex items-start gap-2 text-xs rounded-xl p-3"
            style={{
              background: "rgba(239,68,68,0.08)",
              color: C.red,
              border: `1px solid ${C.red}33`,
            }}
          >
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <CoachResultScreen
            coaching={result}
            shotType={shotType}
            showAd={showResultAd}
            planTier={planTier}
            videoThumb={videoThumb}
            videoThumbAspect={videoThumbAspect}
            videoThumbNeutral={videoThumbNeutral}
            stanceThumb={stanceThumb}
            stanceThumbAspect={stanceThumbAspect}
            stanceThumbNeutral={stanceThumbNeutral}
            followThroughThumb={followThroughThumb}
            followThroughThumbAspect={followThroughThumbAspect}
            followThroughThumbNeutral={followThroughThumbNeutral}
            annotatedVideoUrl={annotatedVideoUrl}
            analysisFile={file}
            analysisFrames={result.analysisFrames}
            ballTrack={result.ballTrack}
            phaseDetection={result.phaseDetection}
            profile={profile}
            onCreditsChanged={refreshProfile}
            onUpgrade={() => setTab("pricing")}
            onPlanReady={() => {
              onPlanReady({
                category: result.category,
                incorrect: [
                  result.mainFocus?.label,
                  ...(result.otherObservations || []),
                ].filter(Boolean),
              });
              setTab("plan");
            }}
          />
        )}
      </div>
    </>
  );
}
