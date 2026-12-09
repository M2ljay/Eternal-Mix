import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)
import ts from "typescript";

const source = readFileSync(new URL("../src/upNext.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", js)(mod, mod.exports);
const { startPlan, needsMore, upNextRequest, newTracks, trimCount, createUpNext, UP_NEXT_MAX_MISSES } = mod.exports;

const song = (id, extra = {}) => ({ id, videoId: id, type: "track", name: `Song ${id}`, sourceKey: "youtubeMusic", ...extra });
const episode = (id) => song(id, { isPodcast: true });
const ids = (tracks) => tracks.map((track) => track.videoId);

// A fake YouTube Music: every song radio is endless; an answer is a window of 50 from the asked song.
function fakeYouTubeMusic() {
  const calls = [];
  const fetcher = async (request) => {
    calls.push(request);
    const base = request.videoId;
    const tracks = [song(base), ...Array.from({ length: 49 }, (_, index) => song(`${base}-r${index + 1}`))];
    return { tracks, playlistId: request.playlistId && !request.radio ? request.playlistId : `RDAMVM${base}` };
  };
  return { calls, fetcher };
}

// The player's loop, as localAudio runs it: play, top up when low, advance; stop at the end.
async function listen(plan, fetcher, songsToHear) {
  let queue = [...plan.tracks];
  let index = plan.index;
  const source = plan.context ? createUpNext(plan.context, fetcher) : null;
  const heard = [];
  while (heard.length < songsToHear) {
    heard.push(queue[index].videoId);
    if (source && needsMore(queue.length, index)) queue = [...queue, ...newTracks(queue, await source.more(queue))];
    if (index >= queue.length - 1) break; // the queue ended: playback stops
    index += 1;
  }
  return { heard, queue };
}

test("the bug: a single picked song used to be queued alone, so playback stopped after it", async () => {
  const { fetcher } = fakeYouTubeMusic();
  const before = await listen({ tracks: [song("picked")], index: 0, context: null }, fetcher, 20);
  assert.deepEqual(before.heard, ["picked"]);
});

test("a picked song plays first, then its radio, without end", async () => {
  const { calls, fetcher } = fakeYouTubeMusic();
  const plan = startPlan([song("a"), song("picked"), song("c")], 1, "song");
  assert.deepEqual(ids(plan.tracks), ["picked"]);
  assert.deepEqual(plan.context, { playlistId: "RDAMVMpicked", radio: false });
  const { heard } = await listen(plan, fetcher, 300);
  assert.equal(heard.length, 300);
  assert.equal(heard[0], "picked");
  assert.equal(heard[1], "picked-r1");
  assert.equal(new Set(heard).size, heard.length, "no song repeats");
  assert.deepEqual(calls[0], { videoId: "picked", playlistId: "RDAMVMpicked", radio: false, exclude: ["picked"] });
  // Later requests continue the radio from the last queued song.
  assert.equal(calls[1].playlistId, "RDAMVMpicked");
  assert.equal(calls[1].videoId, "picked-r49");
});

test("an album or playlist plays in order, then its radio continues", async () => {
  const { calls, fetcher } = fakeYouTubeMusic();
  const album = [song("t1"), song("t2"), song("t3"), song("t4"), song("t5"), song("t6")];
  const plan = startPlan(album, 1, "list", "OLAKalbum");
  assert.deepEqual(ids(plan.tracks), ids(album));
  assert.equal(plan.index, 1);
  assert.deepEqual(plan.context, { playlistId: "OLAKalbum", radio: true });
  const { heard } = await listen(plan, fetcher, 40);
  assert.deepEqual(heard.slice(0, 5), ["t2", "t3", "t4", "t5", "t6"]);
  assert.equal(heard.length, 40);
  assert.deepEqual(calls[0], { videoId: "t6", playlistId: "OLAKalbum", radio: true, exclude: ["t1", "t2", "t3", "t4", "t5", "t6"] });
  // A playlist given as VL... is asked as its playlist id; a radio id is continued as it is.
  assert.equal(startPlan(album, 0, "list", "VLPLmine").context.playlistId, "PLmine");
  assert.deepEqual(startPlan(album, 0, "list", "RDAMVMx").context, { playlistId: "RDAMVMx", radio: false });
  // A list with no known playlist (library songs, an artist's songs) continues with the last song's radio.
  assert.deepEqual(startPlan(album, 0, "list").context, { playlistId: "", radio: false });
});

test("podcasts are unchanged: nothing is fetched after episodes", async () => {
  const { calls, fetcher } = fakeYouTubeMusic();
  const show = [episode("e1"), episode("e2"), episode("e3")];
  const listPlan = startPlan(show, 1, "list");
  assert.deepEqual([ids(listPlan.tracks), listPlan.index, listPlan.context], [["e1", "e2", "e3"], 1, null]);
  const single = startPlan(show, 2, "song");
  assert.deepEqual([ids(single.tracks), single.context], [["e3"], null]);
  const { heard } = await listen(listPlan, fetcher, 50);
  assert.deepEqual(heard, ["e2", "e3"]);
  assert.equal(calls.length, 0);
  // A list ending in an episode takes nothing either, and radios never bring episodes in.
  assert.equal(upNextRequest({ playlistId: "", radio: false }, [song("s"), episode("e")]), null);
  assert.deepEqual(ids(newTracks([song("s")], [song("s"), episode("e"), song("n")])), ["n"]);
});

test("gives up after repeated empty answers, and errors count as empty", async () => {
  let calls = 0;
  const source = createUpNext({ playlistId: "RDAMVMx", radio: false }, async () => { calls += 1; throw new Error("offline"); });
  for (let attempt = 0; attempt < 5; attempt += 1) assert.deepEqual(await source.more([song("x")]), []);
  assert.equal(calls, UP_NEXT_MAX_MISSES);
});

test("low water, exclude list and queue trimming", () => {
  assert.equal(needsMore(1, 0), true);
  assert.equal(needsMore(10, 6), true);
  assert.equal(needsMore(10, 5), false);
  assert.equal(needsMore(0, -1), false);
  const queue = Array.from({ length: 400 }, (_, index) => song(`s${index}`));
  assert.equal(upNextRequest({ playlistId: "", radio: true }, queue).radio, false);
  assert.equal(upNextRequest({ playlistId: "", radio: false }, queue).exclude.length, 300);
  assert.equal(trimCount(100, 90), 0);
  assert.equal(trimCount(450, 300), 50);
  assert.equal(trimCount(450, 60), 10);
  assert.equal(trimCount(450, 20), 0);
});
