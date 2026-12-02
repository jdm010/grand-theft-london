import numpy as np


def median3(a):
    """3x3 median filter with edge padding, numpy only (removes LiDAR speckle on roofs)."""
    p = np.pad(a, 1, mode='edge')
    stack = np.stack([p[r:r + a.shape[0], c:c + a.shape[1]] for r in range(3) for c in range(3)])
    return np.median(stack, axis=0)
