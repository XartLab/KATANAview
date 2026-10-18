import { expect, test } from '@playwright/test'
import { open } from './support'

// 仅在诊断分支验证失败附件，不是回归测试，必须保留失败状态。
test('artifact-roundtrip-chart-controlled-assertion', async ({ page }) => {
  await open(page)
  await expect(page.locator('canvas').first()).toBeVisible()
  await expect(page.locator('body')).toContainText('ARTIFACT_ROUNDTRIP_CHART_EXPECTED_FAILURE')
})
