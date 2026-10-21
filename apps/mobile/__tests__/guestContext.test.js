const React = require('react');
const { render, act } = require('@testing-library/react-native');

let mockAuth = { isLoggedIn: false };
jest.mock('../src/context/AuthContext', () => ({ useAuth: () => mockAuth }));

const mockNav = { isReady: jest.fn(() => true), navigate: jest.fn() };
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: mockNav }));

const { GuestProvider, useGuest } = require('../src/context/GuestContext');

let latest;
function Probe() {
  latest = useGuest();
  return null;
}
const mount = () => render(<GuestProvider><Probe /></GuestProvider>);

beforeEach(() => {
  mockAuth = { isLoggedIn: false };
  mockNav.navigate.mockClear();
  mockNav.isReady.mockReturnValue(true);
});

it('starts as not browsing, so a restart always returns to Landing', () => {
  mount();
  expect(latest.isGuestBrowsing).toBe(false);
});

it('enters and exits guest browsing', () => {
  mount();
  act(() => latest.enterGuestBrowsing());
  expect(latest.isGuestBrowsing).toBe(true);
  act(() => latest.exitGuestBrowsing());
  expect(latest.isGuestBrowsing).toBe(false);
});

it('is never active alongside a real session and clears when one appears', () => {
  const view = mount();
  act(() => latest.enterGuestBrowsing());
  expect(latest.isGuestBrowsing).toBe(true);

  mockAuth = { isLoggedIn: true };
  view.rerender(<GuestProvider><Probe /></GuestProvider>);
  expect(latest.isGuestBrowsing).toBe(false);

  // Even if something tries to re-enter while signed in, it stays off.
  act(() => latest.enterGuestBrowsing());
  expect(latest.isGuestBrowsing).toBe(false);
});

it('leaveGuestTo ends browsing, then opens the requested signed-out screen once', () => {
  mount();
  act(() => latest.enterGuestBrowsing());
  act(() => latest.leaveGuestTo('Register'));
  expect(latest.isGuestBrowsing).toBe(false);
  expect(mockNav.navigate).toHaveBeenCalledTimes(1);
  expect(mockNav.navigate).toHaveBeenCalledWith('Register');
});

it('does not navigate to a signed-out screen when a session exists', () => {
  mockAuth = { isLoggedIn: true };
  mount();
  act(() => latest.leaveGuestTo('Login'));
  expect(mockNav.navigate).not.toHaveBeenCalled();
});
