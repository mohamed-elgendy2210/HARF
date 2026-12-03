export function suggestNextToTargetRegion(movable, target, tolerance) {
  const regionWidth = movable.width;
  const regionHeight = Math.min(200, Math.max(movable.height, target.height));
  const gap = Math.max(0, Number(tolerance) / 2);
  const leftX = target.x - movable.width - gap;
  const rightX = target.x + target.width + gap;
  const leftFits = leftX >= 0;
  const rightFits = rightX + regionWidth <= 1000;
  const x = leftFits || !rightFits ? leftX : rightX;
  const boundedX = Math.max(0, Math.min(1000 - regionWidth, Math.round(x)));
  const y = target.y + (target.height - regionHeight) / 2;

  return {
    x: boundedX,
    y: Math.max(0, Math.min(1000 - regionHeight, Math.round(y))),
    width: regionWidth,
    height: regionHeight
  };
}
