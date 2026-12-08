export type FeedbackDisplayMediaOptions = DisplayMediaStreamOptions & {
  readonly preferCurrentTab?: boolean;
  readonly selfBrowserSurface?: "include" | "exclude";
  readonly surfaceSwitching?: "include" | "exclude";
};

export function stopStreams(...streams: Array<MediaStream | null | undefined>) {
  const stopped = new Set<MediaStreamTrack>();
  streams.forEach((stream) => stream?.getTracks().forEach((track) => {
    if (stopped.has(track)) return;
    stopped.add(track);
    track.stop();
  }));
}

export function tracksByKind(stream: MediaStream | null, kind: "audio" | "video") {
  if (!stream) return [];
  const typedGetter = kind === "audio" ? stream.getAudioTracks : stream.getVideoTracks;
  if (typeof typedGetter === "function") return typedGetter.call(stream);
  return stream.getTracks().filter((track) => track.kind === kind);
}

export function mediaStreamFromTracks(tracks: MediaStreamTrack[]) {
  if (typeof MediaStream !== "undefined") return new MediaStream(tracks);
  return { getTracks: () => tracks } as MediaStream;
}

export function hasLiveVideoTrack(stream: MediaStream) {
  return tracksByKind(stream, "video").some((track) => track.readyState !== "ended");
}
