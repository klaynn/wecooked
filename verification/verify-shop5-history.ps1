param(
  [Parameter(Mandatory = $true)][string]$Baseline,
  [Parameter(Mandatory = $true)][string]$Target,
  [Parameter(Mandatory = $true)][string]$ContractFreeze,
  [Parameter(Mandatory = $true)][string]$Shop4Reference
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$contract = 'docs/milestones/MOBILE-SHOP5-custom-shopping-items-recipe-provenance.md'

# Exact strict 25-path SHOP5 implementation/test allowlist in contract section 7.
# Verification tooling and later milestones are outside the SHOP5-only interval.
$allowlist = @(
  'apps/api/src/modules/shopping-lists/shopping-list.model.js',
  'apps/api/src/modules/shopping-lists/shopping-list.validation.js',
  'apps/api/src/modules/shopping-lists/shopping-list.service.js',
  'apps/api/src/modules/shopping-lists/shopping-list.serializer.js',
  'apps/api/src/modules/shopping-lists/shopping-list.controller.js',
  'apps/api/src/modules/shopping-lists/shopping-list.routes.js',
  'apps/api/src/modules/shopping-lists/shopping-list.custom-label.js',
  'apps/api/src/modules/recipes/recipe.service.js',
  'apps/api/src/modules/recipes/recipe.repository.js',
  'apps/mobile/src/api/shoppingListService.js',
  'apps/mobile/src/api/shoppingListErrors.js',
  'apps/mobile/src/context/ShoppingListContext.js',
  'apps/mobile/src/screens/ShoppingListScreen.js',
  'apps/mobile/src/utils/shoppingListGrouping.js',
  'apps/mobile/src/utils/shoppingCustomLabel.js',
  'apps/mobile/__tests__/shoppingListStaticAudit.test.js',
  'apps/mobile/__tests__/shoppingListInteraction.test.js',
  'apps/mobile/__tests__/shoppingListService.test.js',
  'apps/mobile/__tests__/shoppingListGrouping.test.js',
  'apps/api/test/shopping-list-model.test.js',
  'apps/api/test/shopping-list-validation.test.js',
  'apps/api/test/shopping-list-service.test.js',
  'apps/api/test/shopping-list-routes.test.js',
  'apps/api/test/shopping-list-mongo.test.js',
  'apps/api/test/recipe-service.test.js'
)
$conditionalPaths = @(
  'apps/api/src/modules/shopping-lists/shopping-list.repository.js',
  'apps/mobile/src/components/SwipeToDelete.js',
  'apps/api/test/shopping-list-repository.test.js',
  'apps/mobile/__tests__/mealPlanShopping.test.js'
)
if ($allowlist.Count -ne 25 -or @($allowlist | Sort-Object -Unique).Count -ne 25) {
  throw 'SHOP5 strict allowlist must contain exactly 25 distinct paths'
}
foreach ($file in $conditionalPaths) {
  if ($allowlist -ccontains $file) {
    throw "Conditional SHOP5 path requires explicit approval before inclusion: $file"
  }
}

function Git-Output([string[]]$Arguments) {
  $lines = @(& git -C $repoRoot @Arguments)
  if ($LASTEXITCODE -ne 0) {
    throw "Git failed ($LASTEXITCODE): git $($Arguments -join ' ')"
  }
  return $lines
}

function Resolve-Commit([string]$Reference) {
  $resolved = @(Git-Output @('rev-parse', '--verify', "$Reference^{commit}"))
  if ($resolved.Count -ne 1 -or $resolved[0] -notmatch '^[0-9a-f]{40}$') {
    throw "Expected one full commit SHA for $Reference"
  }
  return $resolved[0]
}

function Assert-Ancestor([string]$Older, [string]$Newer) {
  & git -C $repoRoot merge-base --is-ancestor $Older $Newer
  if ($LASTEXITCODE -ne 0) {
    throw "Required history anchor is absent: $Older -> $Newer"
  }
}

$base = Resolve-Commit $Baseline
$targetCommit = Resolve-Commit $Target
$freeze = Resolve-Commit $ContractFreeze
$shop4 = Resolve-Commit $Shop4Reference
Assert-Ancestor $base $freeze
Assert-Ancestor $freeze $targetCommit

$shop4Paths = @(Git-Output @('diff-tree', '--no-commit-id', '--name-only', '-r', $shop4) |
  Where-Object { $_ })
if ($shop4Paths.Count -ne 17) {
  throw "Expected 17 reviewed SHOP4 paths; found $($shop4Paths.Count)"
}
$shop4Drift = @(Git-Output (@('diff', '--name-only', $shop4, $base, '--') + $shop4Paths) |
  Where-Object { $_ })
if ($shop4Drift.Count -ne 0) {
  throw "Reviewed SHOP4 files changed at integration baseline: $($shop4Drift -join ', ')"
}

$commits = @(Git-Output @('rev-list', '--reverse', "$base..$targetCommit") |
  Where-Object { $_ })
if ($commits.Count -eq 0) { throw 'SHOP5-only history interval is empty' }

$contractAdds = 0
$addedLabels = @{}
foreach ($commit in $commits) {
  $rows = @(Git-Output @('diff-tree', '--no-commit-id', '--name-status',
      '--no-renames', '-r', '-m', $commit) | Where-Object { $_ })
  foreach ($row in $rows) {
    $fields = $row -split [char]9
    if ($fields.Count -ne 2 -or $fields[0] -notmatch '^[AMDT]$') {
      throw "Unexpected diff row in $($commit): $row"
    }
    $status = $fields[0]
    $file = $fields[1]
    if ($file -eq $contract) {
      if ($commit -ne $freeze -or $status -ne 'A') {
        throw "Frozen SHOP5 contract changed in $commit"
      }
      $contractAdds += 1
    } elseif ($conditionalPaths -ccontains $file) {
      throw "Conditional SHOP5 path requires explicit approval before inclusion in $($commit): $file"
    } elseif ($allowlist -cnotcontains $file) {
      throw "SHOP5 scope drift in $($commit): $file"
    }
    if ($status -eq 'A' -and $file -in @(
      'apps/api/src/modules/shopping-lists/shopping-list.custom-label.js',
      'apps/mobile/src/utils/shoppingCustomLabel.js'
    )) { $addedLabels[$file] = $true }
  }
}
if ($contractAdds -ne 1) {
  throw "Expected one SHOP5 contract addition; found $contractAdds"
}
if ($addedLabels.Count -ne 2) {
  throw 'Both SHOP5 custom-label utilities must be added in the verified interval'
}
$contractDrift = @(Git-Output @('diff', '--name-only', $freeze, $targetCommit, '--', $contract) |
  Where-Object { $_ })
if ($contractDrift.Count -ne 0) { throw 'Frozen SHOP5 contract differs at target' }

Write-Output "SHOP5_HISTORY_PASS baseline=$base target=$targetCommit commits=$($commits.Count) shop4_unchanged=17 contract_additions=1"
