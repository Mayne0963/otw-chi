/** Scheduled routes sold by time. Each price is hours per month times the hourly rate. */
export const BUSINESS_ROUTE_RATE = { hourly: '$60', minimumHours: 2 };

export const businessRoutes = [
  { id: 'route-starter', name: 'Business Route Starter', price: '$520 / month', schedule: '1 visit a week', miles: 130 },
  { id: 'route-regular', name: 'Business Route Regular', price: '$1,560 / month', schedule: '3 visits a week', miles: 390 },
  { id: 'route-daily', name: 'Business Route Daily', price: '$2,600 / month', schedule: '5 visits a week', miles: 650 },
].map(route => ({
  ...route,
  features: [
    route.schedule + ', up to 2 hours each',
    route.miles + ' Mayne Miles a month',
    'Several stops in one visit',
    'Monthly invoice',
  ],
}));
