jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/api/client', () => ({ api: { post: jest.fn() }, ApiError: class ApiError extends Error {} }));

const { api } = require('../src/api/client');
const { REPORT_REASONS, getReportNoteError } = require('../src/components/ReportReasonModal');
const { reportCommunityPost, reportCommunityComment } = require('../src/api/communityService');

describe('getReportNoteError', () => {
  it.each([
    ['', 'Tell us what is wrong.'],
    ['   ', 'Tell us what is wrong.'],
    ['abcd', 'Add a little more detail (at least 5 characters).'],
  ])('rejects %j', (value, message) => {
    expect(getReportNoteError(value)).toBe(message);
  });

  it.each([
    ['--000'], ['-----'], ['00000'], ['12345678'], ['!!!!!!!!'], ['aaaaaaaa'], ['ok ----0000'], ['hhhhhhhh hhhhhhh'],
    ['hdfkgjs sdfghjk'], ['@@@ ### $$$ %%%'], ['a-1-2-3-4-5-6'],
  ])('rejects spam-like or non-letter text %j', (value) => {
    expect(getReportNoteError(value)).not.toBeNull();
  });

  it('rejects text over 300 characters', () => {
    expect(getReportNoteError(`${'word '.repeat(70)}`)).toBe('Keep it to 300 characters or fewer.');
  });

  it('rejects control characters', () => {
    expect(getReportNoteError('This is rude\u0007 text')).not.toBeNull();
  });

  it.each([
    ['This post is selling something unrelated to cooking.'],
    ['They keep insulting other members in the comments'],
    ['Wrong info: chicken is not safe at 100 degrees F'],
    ['Maling impormasyon po ito tungkol sa adobo'],
    ['Line one of the problem\nLine two of the problem'],
  ])('accepts a real description %j', (value) => {
    expect(getReportNoteError(value)).toBeNull();
  });
});

describe('report reasons and service', () => {
  beforeEach(() => { api.post.mockReset(); api.post.mockResolvedValue({ reported: true }); });

  it('still offers "Something else" as the free-text reason', () => {
    expect(REPORT_REASONS.map((reason) => reason.value)).toEqual(['spam', 'harassment', 'inappropriate', 'misinformation', 'other']);
  });

  it('sends only the reason when there is no note', async () => {
    await reportCommunityPost('507f1f77bcf86cd799439011', 'spam');
    expect(api.post).toHaveBeenCalledWith('/community/posts/507f1f77bcf86cd799439011/report', { body: { reason: 'spam' } });
  });

  it('sends a trimmed note with "other"', async () => {
    await reportCommunityComment('507f1f77bcf86cd799439012', 'other', '  They are being rude to everyone.  ');
    expect(api.post).toHaveBeenCalledWith('/community/comments/507f1f77bcf86cd799439012/report', {
      body: { reason: 'other', note: 'They are being rude to everyone.' },
    });
  });
});
