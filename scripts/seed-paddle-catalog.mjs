import { Environment, Paddle } from '@paddle/paddle-node-sdk'

const apiKey = process.env.PADDLE_API_KEY

if (!apiKey) {
  console.error('Set PADDLE_API_KEY in your terminal for the Paddle sandbox account.')
  process.exit(1)
}

const paddle = new Paddle(apiKey, { environment: Environment.sandbox })

const plans = [
  {
    name: 'Community',
    description: 'For smaller congregations that need essential church management.',
    amount: '5399',
    annualAmount: '53990',
  },
  {
    name: 'Growth',
    description: 'For growing churches with multiple locations and regular reporting.',
    amount: '6499',
    annualAmount: '64990',
  },
  {
    name: 'Pro',
    description: 'For established churches and organizations that need maximum flexibility.',
    amount: '9499',
    annualAmount: '94990',
  },
]

async function seed() {
  const catalog = {}

  for (const plan of plans) {
    const product = await paddle.products.create({
      name: plan.name,
      taxCategory: 'saas',
      description: plan.description,
    })

    const monthly = await paddle.prices.create({
      productId: product.id,
      description: `${plan.name} monthly USD`,
      name: 'Monthly',
      unitPrice: { amount: plan.amount, currencyCode: 'USD' },
      billingCycle: { interval: 'month', frequency: 1 },
      trialPeriod: { interval: 'day', frequency: 30 },
    })

    const annual = await paddle.prices.create({
      productId: product.id,
      description: `${plan.name} annual USD`,
      name: 'Annual',
      unitPrice: { amount: plan.annualAmount, currencyCode: 'USD' },
      billingCycle: { interval: 'year', frequency: 1 },
      trialPeriod: { interval: 'day', frequency: 30 },
    })

    catalog[plan.name] = {
      productId: product.id,
      monthlyPriceId: monthly.id,
      annualPriceId: annual.id,
    }
  }

  console.log(JSON.stringify(catalog, null, 2))
}

seed().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Unable to seed the Paddle catalog.')
  process.exit(1)
})
