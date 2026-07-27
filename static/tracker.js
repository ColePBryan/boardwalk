// static/tracker.js

class SimpleTracker {
  constructor(iouThreshold = 0.3, maxAge = 10) {
    this.iouThreshold = iouThreshold;
    this.maxAge = maxAge;
    this.tracks = [];  // {id, box, age, data}
    this.nextId = 1;
  }

  iou(a, b) {
    const x1 = Math.max(a.x1, b.x1);
    const y1 = Math.max(a.y1, b.y1);
    const x2 = Math.min(a.x2, b.x2);
    const y2 = Math.min(a.y2, b.y2);
    if (x2 <= x1 || y2 <= y1) return 0;
    const intersection = (x2 - x1) * (y2 - y1);
    const areaA = (a.x2 - a.x1) * (a.y2 - a.y1);
    const areaB = (b.x2 - b.x1) * (b.y2 - b.y1);
    return intersection / (areaA + areaB - intersection);
  }

  update(detections) {
    const matched = new Set();
    const matchedTracks = new Set();

    // Greedy matching: best IoU first
    const pairs = [];
    for (let di = 0; di < detections.length; di++) {
      for (let ti = 0; ti < this.tracks.length; ti++) {
        const score = this.iou(detections[di], this.tracks[ti].box);
        if (score >= this.iouThreshold) {
          pairs.push({ di, ti, score });
        }
      }
    }
    pairs.sort((a, b) => b.score - a.score);

    const results = [];
    for (const { di, ti } of pairs) {
      if (matched.has(di) || matchedTracks.has(ti)) continue;
      matched.add(di);
      matchedTracks.add(ti);
      this.tracks[ti].box = detections[di];
      this.tracks[ti].age = 0;
      this.tracks[ti].data = detections[di];
      results.push({ ...detections[di], trackId: this.tracks[ti].id });
    }

    // New tracks for unmatched detections
    for (let di = 0; di < detections.length; di++) {
      if (matched.has(di)) continue;
      const id = this.nextId++;
      this.tracks.push({ id, box: detections[di], age: 0, data: detections[di] });
      results.push({ ...detections[di], trackId: id });
    }

    // Age out unmatched tracks
    this.tracks = this.tracks.filter((t, i) => {
      if (matchedTracks.has(i)) return true;
      t.age++;
      return t.age <= this.maxAge;
    });

    return results;
  }

  reset() {
    this.tracks = [];
    this.nextId = 1;
  }
}
