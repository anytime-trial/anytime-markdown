import {
  getActivityTrendChartPlacement,
  getActivityTrendChartWidth,
} from '../utils/c4ViewerHelpers';

describe('getActivityTrendChartWidth', () => {
  it('caps the trend chart popup width when element details are hidden', () => {
    expect(getActivityTrendChartWidth(false)).toBe('min(1000px, calc(100% - 16px))');
  });

  it('caps the trend chart popup width while reserving selected element details space', () => {
    expect(getActivityTrendChartWidth(true)).toBe('min(1000px, calc(100% - 256px))');
  });

  it('places the trend chart as an inset graph popup', () => {
    expect(getActivityTrendChartPlacement()).toEqual({
      position: 'absolute',
      left: 8,
      bottom: 8,
      zIndex: 9,
    });
  });
});
