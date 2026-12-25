<template>
  <div class="products">
    <div class="filter-section">
      <el-card>
        <el-form :model="searchForm" inline class="search-form">
          <el-form-item :label="t('products.searchName')">
            <el-input
              v-model="searchForm.name"
              :placeholder="t('products.searchName')"
              clearable
              style="width: 200px"
            />
          </el-form-item>
          <el-form-item :label="t('products.category')">
            <el-select
              v-model="searchForm.category_id"
              :placeholder="t('products.selectCategory')"
              clearable
              style="width: 180px"
            >
              <el-option
                v-for="opt in categoryOptions"
                :key="opt.id"
                :label="opt.name"
                :value="opt.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('products.stockStatus')">
            <el-select
              v-model="searchForm.stockStatus"
              :placeholder="t('products.stockStatus')"
              clearable
              style="width: 140px"
            >
              <el-option :label="t('products.stockOptions.normal')" value="normal" />
              <el-option :label="t('products.stockOptions.low')" value="low" />
              <el-option :label="t('products.stockOptions.out')" value="out" />
            </el-select>
          </el-form-item>
          <!--
            内容完整度筛选（第 60 轮加的下拉）：第 62 轮被**表格上方的汇总条**取代 ——
            同一个筛选给两个入口会让人怀疑"这两个是不是不一样的东西"。
            汇总条既显示数量又能点，功能是它的超集。
          -->
          <el-form-item :label="t('products.listingFilter')">
            <el-select
              v-model="searchForm.listingStatus"
              :placeholder="t('products.listingFilter')"
              clearable
              style="width: 150px"
            >
              <el-option :label="t('products.listingFilterAll')" value="" />
              <el-option :label="t('products.listingFilterOnShelf')" value="on_shelf" />
              <el-option :label="t('products.listingFilterDelisted')" value="delisted" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-button type="primary" @click="handleSearch">
              <AppIcon name="search" />
              {{ t('common.search') }}
            </el-button>
            <el-button @click="resetSearch">
              <AppIcon name="refresh" />
              {{ t('common.reset') }}
            </el-button>
          </el-form-item>
        </el-form>
      </el-card>
    </div>

    <!--
      内容完整度汇总（第 62 轮）：

      「缺什么」从**每行两个标签**挪到这里 —— 因为生产上几乎每行都缺，
      逐行重复就成了噪音。运营第一眼看到的是"还差多少"，
      点一下那个数字就把列表筛成只剩要补的。
    -->
    <div v-if="contentSummary" class="content-summary-bar">
      <span class="content-summary-bar__total">
        {{ t('products.contentSummaryTotal', { count: contentSummary.total }) }}
      </span>
      <!-- 第 99 轮：全都齐了 → 一个正向结论，而不是一排 0 -->
      <span v-if="allContentComplete" class="content-chip is-complete" data-testid="content-all-complete">
        {{ t('products.contentAllComplete') }}
      </span>
      <button
        v-if="chipVisible('missing_name_th', contentSummary.missingNameTh)"
        type="button"
        class="content-chip"
        :class="{ 'is-active': searchForm.content === 'missing_name_th' }"
        :title="t('products.contentOptions.missingNameTh')"
        @click="toggleContentFilter('missing_name_th')"
      >
        <span class="content-chip__label">{{ t('products.contentOptions.missingNameTh') }}</span>
        <span class="content-chip__count">{{ contentSummary.missingNameTh }}</span>
      </button>
      <button
        v-if="chipVisible('missing_description', contentSummary.missingDescription)"
        type="button"
        class="content-chip"
        :class="{ 'is-active': searchForm.content === 'missing_description' }"
        :title="t('products.contentOptions.missingDescription')"
        @click="toggleContentFilter('missing_description')"
      >
        <span class="content-chip__label">{{ t('products.contentOptions.missingDescription') }}</span>
        <span class="content-chip__count">{{ contentSummary.missingDescription }}</span>
      </button>
      <!--
        第 82 轮：多语言描述（第 79 轮加的 description_th / description_en）。

        以前汇总口径只认 name_th / description → 运营在汇总条上**看不到**
        "还差泰文描述 / 英文描述的商品"，补这两种内容在后台没有入口。
        口径与接口的 CONTENT_CLAUSES 是同一张表，数字与筛出来的条数必然一致。

        故意**不做**「无值 / 空串」拆分：这两列的四个写入路径都把空串归一成 NULL，
        拆出来的"空串"那一档永远是 0 —— 摆两个恒为 0 的入口只会误导运营。
      -->
      <button
        v-if="chipVisible('missing_description_th', contentSummary.missingDescriptionTh)"
        type="button"
        class="content-chip"
        :class="{ 'is-active': searchForm.content === 'missing_description_th' }"
        :title="t('products.contentOptions.missingDescriptionTh')"
        @click="toggleContentFilter('missing_description_th')"
      >
        <span class="content-chip__label">{{ t('products.contentOptions.missingDescriptionTh') }}</span>
        <span class="content-chip__count">{{ contentSummary.missingDescriptionTh }}</span>
      </button>
      <button
        v-if="chipVisible('missing_description_en', contentSummary.missingDescriptionEn)"
        type="button"
        class="content-chip"
        :class="{ 'is-active': searchForm.content === 'missing_description_en' }"
        :title="t('products.contentOptions.missingDescriptionEn')"
        @click="toggleContentFilter('missing_description_en')"
      >
        <span class="content-chip__label">{{ t('products.contentOptions.missingDescriptionEn') }}</span>
        <span class="content-chip__count">{{ contentSummary.missingDescriptionEn }}</span>
      </button>
      <!--
        第 67 轮：把"缺"拆成两种 —— **连这一列都没有**（NULL）与
        **有这一列但是空的**（''）。两者的修法不一样：
        前者要补写，后者要么补写要么清掉（免得看着像填过）。
        点下面这两个数字可以直接筛出对应的那一批。
      -->
      <span class="content-summary-bar__detail">
        <button
          v-if="chipVisible('no_name_th', noNameThCount)"
          type="button"
          class="content-detail-link"
          :class="{ 'is-active': searchForm.content === 'no_name_th' }"
          @click="toggleContentFilter('no_name_th')"
        >
          {{ t('products.contentDetail.noNameTh', { count: noNameThCount }) }}
        </button>
        <button
          v-if="chipVisible('blank_name_th', blankNameThCount)"
          type="button"
          class="content-detail-link"
          :class="{ 'is-active': searchForm.content === 'blank_name_th' }"
          @click="toggleContentFilter('blank_name_th')"
        >
          {{ t('products.contentDetail.blankNameTh', { count: blankNameThCount }) }}
        </button>
        <button
          v-if="chipVisible('no_description', noDescriptionCount)"
          type="button"
          class="content-detail-link"
          :class="{ 'is-active': searchForm.content === 'no_description' }"
          @click="toggleContentFilter('no_description')"
        >
          {{ t('products.contentDetail.noDescription', { count: noDescriptionCount }) }}
        </button>
        <button
          v-if="chipVisible('blank_description', blankDescriptionCount)"
          type="button"
          class="content-detail-link"
          :class="{ 'is-active': searchForm.content === 'blank_description' }"
          @click="toggleContentFilter('blank_description')"
        >
          {{ t('products.contentDetail.blankDescription', { count: blankDescriptionCount }) }}
        </button>
      </span>
    </div>

    <div class="admin-module-toolbar">
      <el-button v-if="isAdminOrAbove" type="primary" data-testid="products-add-btn" @click="showAddDialog">
        <AppIcon name="plus" />
        {{ t('products.addProduct') }}
      </el-button>
      <!-- CSV 批量导入：可批量改价改库存，与商品写接口同限 admin/super_admin -->
      <el-button v-if="isAdminOrAbove" data-testid="products-import-btn" @click="openCsvImport">
        <AppIcon name="upload" />
        {{ t('products.csvImport') }}
      </el-button>
      <el-button data-testid="products-export-btn" @click="exportCsv">
        <AppIcon name="download" />
        {{ t('products.csvExport') }}
      </el-button>
    </div>

    <!-- CSV 导入对话框 -->
    <CsvImportDialog
      ref="csvImportRef"
      type="products"
      subject-key="name"
      :hint="t('products.csvHint')"
      :valid-columns="productCsvColumns"
      @imported="reloadAfterWrite"
    />

    <div class="table-section">
      <el-card>
        <template #header>
          <div class="table-header">
            <span>{{ t('products.title') }}</span>
            <span class="table-info" :title="t('products.listTotalHint')">{{ t('products.listTotal') }} {{ totalProducts }}</span>
          </div>
        </template>
        <div class="table-wrapper">
      <!-- 批量操作：选中后出现（成批上下架/删除，运营的高频动作） -->
      <div
        v-if="isAdminOrAbove && selectedProductIds.length"
        style="margin-bottom: 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border: 1px solid #dbeafe; background: #eff6ff; border-radius: 8px; padding: 8px 12px;"
      >
        <span style="font-size: 14px; color: #1e40af;">
          {{ t('products.bulkSelected', { count: selectedProductIds.length }) }}
        </span>
        <el-button size="small" :loading="bulkActing" @click="bulkUpdate('activate')">
          {{ t('products.bulkActivate') }}
        </el-button>
        <el-button size="small" :loading="bulkActing" @click="bulkUpdate('deactivate')">
          {{ t('products.bulkDeactivate') }}
        </el-button>
        <el-button size="small" type="danger" plain :loading="bulkActing" @click="bulkDelete">
          {{ t('common.delete') }}
        </el-button>
        <!--
          批量补内容（第 69 轮做泰文名；第 83 轮扩到四个字段）：
          生产上 17 个商品缺泰文名，一个一个开弹窗填就是 17 次进出。
          这里把选中的商品摆在一个对话框里逐行填，一次提交。
          描述的三种语言也在这里补 —— 以前只能走 CSV 往返。
        -->
        <el-button size="small" type="primary" plain @click="openBulkContent">
          {{ t('products.bulkFillContent') }}
        </el-button>
      </div>

      <!--
        批量补内容的对话框（第 69 轮 / 第 83 轮扩字段）
        每个商品一块：中文名（让运营对得上货）+ 四个输入框。

        data-testid 沿用旧名 bulk-name-th-row —— 第 69 轮的 e2e 依赖它，
        改名要同步改那条 spec，收益只是"名字好看"，不值。
      -->
      <el-dialog
        v-model="bulkContentVisible"
        :title="t('products.bulkFillContent')"
        width="min(760px, 94vw)"
        :close-on-click-modal="false"
      >
        <p class="text-sm text-gray-500 mb-3">{{ t('products.bulkFillContentHint') }}</p>
        <div class="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
          <div
            v-for="row in bulkContentRows"
            :key="row.id"
            :data-testid="'bulk-name-th-row'"
            :data-id="row.id"
            class="border-b border-gray-100 pb-3 last:border-b-0"
          >
            <div class="text-sm font-medium text-gray-700 mb-1 truncate" :title="row.name">{{ row.name }}</div>
            <el-input
              v-model="row.name_th"
              size="small"
              :placeholder="t('products.bulkFillContentNameTh')"
              maxlength="200"
            />
            <el-input
              v-model="row.description"
              type="textarea"
              :rows="2"
              size="small"
              class="mt-1"
              :placeholder="t('products.bulkFillContentDescription')"
              maxlength="2000"
            />
            <el-input
              v-model="row.description_th"
              type="textarea"
              :rows="2"
              size="small"
              class="mt-1"
              :placeholder="t('products.bulkFillContentDescriptionTh')"
              maxlength="2000"
            />
            <el-input
              v-model="row.description_en"
              type="textarea"
              :rows="2"
              size="small"
              class="mt-1"
              :placeholder="t('products.bulkFillContentDescriptionEn')"
              maxlength="2000"
            />
          </div>
        </div>
        <template #footer>
          <el-button @click="bulkContentVisible = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="bulkContentSaving" @click="saveBulkContent">
            {{ t('products.bulkFillContentSave') }}
          </el-button>
        </template>
      </el-dialog>

      <el-table
        ref="productTableRef"
        :data="filteredProducts"
        style="width: 100%"
        v-loading="loading"
        :aria-busy="loading"
        row-key="id"
        border
        stripe
        table-layout="fixed"
        class="product-table"
        :row-class-name="tableRowClassName"
        @selection-change="onSelectionChange"
      
            :empty-text="t('common.noData')">
        <!-- reserve-selection：刷新列表时保住勾选（同订单页的理由） -->
        <el-table-column v-if="isAdminOrAbove" type="selection" width="46" reserve-selection :selectable="row => !isDelisted(row)" />
        <el-table-column prop="id" label="ID" width="54" />

        <el-table-column :label="t('products.image.productImage')" width="72" align="center">
          <template #default="scope">
            <el-image
              :src="scope.row.image || defaultImage"
              :preview-src-list="[scope.row.image || defaultImage]"
              class="product-image"
              fit="cover"
              :lazy="true"
              loading="lazy"
            >
              <template #loading>
                <div class="image-loading">
                  <AppIcon name="refresh" class="is-loading"/>
                </div>
              </template>
              <template #error>
                <div class="image-error">
                  <AppIcon name="image" />
                  <div class="error-text">{{ t('products.image.loadFailed') }}</div>
                </div>
              </template>
            </el-image>
          </template>
        </el-table-column>

        <el-table-column :label="t('products.name')" min-width="150">
          <template #default="scope">
            <div class="product-name-container">
              <div class="product-name" :title="scope.row.name">{{ scope.row.name }}</div>
              <!--
                泰文名（第 69 轮加回来的显示）：
                之前列表里**只显示中文名** —— 运营补完泰文名后在列表上
                **看不到成果**（只能进编辑弹窗确认）。
                现在泰文名显示在中文名下面（灰、小字），补没补一眼可见。

                同时把第 54 轮的标签撤掉：
                第 62 轮已经把"缺什么"挪到表格上方的汇总条了，
                每行再挂两个标签只剩噪音。
              -->
              <div v-if="scope.row.name_th" class="product-name-th" :title="scope.row.name_th">
                {{ scope.row.name_th }}
              </div>
              <!--
                第 54 轮在这里给每行挂「缺泰文名 / 缺描述」两个灰标签，
                第 62 轮**移到了表格上方的汇总条**（见 content-summary-bar）：

                生产上 18 个商品**全部**缺泰文名、16 个缺描述 →
                每行都挂标签，标签就从"提示"变成了**噪音**，
                真正要找的那一行反而被淹没了。
                现在：第一眼看到"还差多少"，想补就点那个数字直接筛。
              -->
            </div>
          </template>
        </el-table-column>

        <el-table-column prop="category" :label="t('products.category')" width="88" min-width="80">
          <template #default="scope">
            <el-tag>{{ getCategoryLabel(scope.row) }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column :label="t('products.shelfStatus')" width="100" min-width="92">
          <template #default="scope">
            <div class="shelf-status-cell">
              <el-tag v-if="isDelisted(scope.row)" type="info" size="small">{{ t('products.shelfDelisted') }}</el-tag>
              <template v-else>
                <el-tag type="success" size="small">{{ t('products.shelfOn') }}</el-tag>
                <!--
                  第 58 轮曾把这个「销售中/未销售」标签去掉，理由是"它和开关是同一件事"——
                  **那个理由是错的**，第 61 轮被 AJ-2 护栏当场抓出来并已改回：

                  这一格里有**两个维度**：
                    · 「在售 / 已下架」= 是否还在列表里（deleted_at）
                    · 「销售中 / 停售」  = 是否**可售**（status）
                  而开关是**操作入口**（点了才改 status），不是状态显示。
                  去掉状态标签后，「在售但停售」和「在售且销售中」在列表里长得一模一样 ——
                  运营只能盯着那个小开关的开关状态猜。
                -->
                <el-tag
                  :type="scope.row.status === 'active' ? 'primary' : 'warning'"
                  size="small"
                  class="shelf-status-second"
                >
                  {{ scope.row.status === 'active' ? t('products.saleActive') : t('products.saleInactive') }}
                </el-tag>
                <!-- 上/下架开关：以前只能看状态、没有任何地方能改（后端 update 也不认 status） -->
                <el-switch
                  v-if="isAdminOrAbove"
                  :model-value="scope.row.status === 'active'"
                  :loading="statusToggling.has(scope.row.id)"
                  :aria-label="t('products.saleActive')"
                  data-testid="product-shelf-switch"
                  class="ml-1"
                  @click.stop
                  @change="(v) => toggleShelf(scope.row, v)"
                />
              </template>
            </div>
          </template>
        </el-table-column>

        <el-table-column prop="price" :label="t('products.price')" width="108" min-width="100" align="right">
          <template #default="scope">
            <div class="price-container">
              <!-- 有折扣时显示折扣价 -->
              <div v-if="scope.row.discount && scope.row.discount > 0" class="price-with-discount">
                <span class="discount-price">฿{{ getDiscountPrice(scope.row) }}</span>
                <span class="original-price">฿{{ scope.row.price }}</span>
                <el-tag type="danger" size="small" class="discount-tag">{{ scope.row.discount }}%</el-tag>
              </div>
              <!-- 无折扣时显示正常价格 -->
              <div v-else class="price-normal">
                <span class="price">฿{{ scope.row.price }}</span>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column prop="points" :label="t('products.points')" width="72" align="right" />

        <el-table-column prop="stock" :label="t('products.stock')" width="92" min-width="84">
          <template #default="scope">
            <div class="stock-info-inline">
              <span :class="{
                'stock-normal': scope.row.stock > 10,
                'stock-low': scope.row.stock > 0 && scope.row.stock <= 10,
                'stock-out': scope.row.stock === 0
              }" class="stock-number">
                {{ scope.row.stock }}
              </span>
              <el-tag
                v-if="scope.row.stock <= 10 && scope.row.stock > 0"
                type="warning"
                size="small"
                class="stock-tag"
              >
                {{ t('products.stockOptions.low') }}
              </el-tag>
              <el-tag
                v-if="scope.row.stock === 0"
                type="danger"
                size="small"
                class="stock-tag"
              >
                {{ t('products.stockOptions.out') }}
              </el-tag>
            </div>
          </template>
        </el-table-column>

        <el-table-column :label="t('common.createTime')" width="96" min-width="90">
          <template #default="scope">
            <span class="create-time" :title="formatDate(scope.row.created_at)">{{ formatDateShort(scope.row.created_at) }}</span>
          </template>
        </el-table-column>

        <el-table-column :label="t('products.actions')" width="100" align="center" fixed="right" class-name="col-actions">
          <template #default="scope">
            <!-- 加载中禁用（第 86 轮 · M6）：旧行还在时操作会作用在错的行上 -->
            <el-dropdown trigger="click" :disabled="loading" @command="(cmd) => handleProductAction(cmd, scope.row)">
              <el-button size="small">
                {{ t('products.actions') }}<AppIcon name="chevronDown" class="el-icon--right"/>
              </el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="view">{{ t('products.viewDetails') }}</el-dropdown-item>
                  <template v-if="isAdminOrAbove">
                    <el-dropdown-item command="edit" divided data-testid="product-action-edit">{{ t('products.edit') }}</el-dropdown-item>
                    <el-dropdown-item command="stock" data-testid="product-action-stock">{{ t('products.adjustStock') }}</el-dropdown-item>
                    <el-dropdown-item v-if="!isDelisted(scope.row)" command="delete" divided data-testid="product-action-delete">
                      {{ t('products.delete') }}
                    </el-dropdown-item>
                    <el-dropdown-item v-else command="restore" divided data-testid="product-action-restore">
                      {{ t('products.restore') }}
                    </el-dropdown-item>
                  </template>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </el-table-column>
      </el-table>
        </div>

      <div class="pagination-section">
        <el-pagination
          v-model:current-page="currentPage"
          v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50, 100]"
          :total="totalProducts"
          layout="total, sizes, prev, pager, next, jumper"
          @size-change="handleSizeChange"
          @current-change="handleCurrentChange"
        />
      </div>
      </el-card>
    </div>

    <!-- 添加/编辑产品对话框 -->
    <el-dialog
      :title="viewOnly
        ? t('products.viewDetails')
        : (isEditing ? t('products.edit') + ' ' + t('products.name') : t('products.addProduct'))"
      v-model="showProductDialog"
      width="800px"
      top="3vh"
      class="product-dialog"
      @close="resetProductForm"
    >
      <div class="dialog-content">
        <el-form
          :model="productForm"
          :rules="productRules"
          ref="productFormRef"
          :disabled="viewOnly"
          label-width="120px"
        >
        <el-form-item :label="t('products.name')" prop="name">
          <el-input v-model="productForm.name" :placeholder="t('products.placeholders.enterName')" />
        </el-form-item>

        <!--
          泰文名（第 54 轮）：泰国顾客看到的名字。

          之前**只有 CSV 导入**能填 name_th，管理端表单没有这个字段 ——
          运营想补泰文名都补不了（生产 18 个商品**全部**没有泰文名，
          泰国用户在泰语界面上看到的是中文/英文商品名）。

          标了 * 是因为它是**内容完整度**的一部分（见列表页的标记）。
        -->
        <el-form-item :label="t('products.nameTh')" prop="name_th">
          <el-input
            v-model="productForm.name_th"
            :placeholder="t('products.placeholders.enterNameTh')"
          />
          <p class="mt-1 text-xs text-gray-500">{{ t('products.nameThHint') }}</p>
        </el-form-item>

        <el-form-item :label="t('products.alias')" prop="alias">
          <el-input v-model="productForm.alias" :placeholder="t('products.placeholders.enterAlias')" />
        </el-form-item>

        <el-form-item :label="t('products.description')" prop="description">
          <el-input
            type="textarea"
            v-model="productForm.description"
            :placeholder="t('products.placeholders.enterDescription')"
            :rows="3"
          />
        </el-form-item>

        <!--
          多语言描述（第 79 轮）。

          门户**早就**按语言取描述了（`getCurrentLanguageValue(product, 'description')`
          会找 description_th / description_en / description_zh），
          可库里**只有基础字段 description** —— 于是泰语/英语顾客
          点进详情页，看到的是同一段中文文案。

          生产实测：17 个上架商品**全部没有泰文名、16 个没有描述**
          → 商品详情页目前全是空白的。这两个字段就是补上那条路。
        -->
        <el-form-item :label="t('products.descriptionTh')" prop="description_th">
          <el-input
            type="textarea"
            v-model="productForm.description_th"
            :placeholder="t('products.placeholders.enterDescriptionTh')"
            :rows="3"
          />
          <p class="mt-1 text-xs text-gray-500">{{ t('products.descriptionThHint') }}</p>
        </el-form-item>

        <el-form-item :label="t('products.descriptionEn')" prop="description_en">
          <el-input
            type="textarea"
            v-model="productForm.description_en"
            :placeholder="t('products.placeholders.enterDescriptionEn')"
            :rows="3"
          />
          <p class="mt-1 text-xs text-gray-500">{{ t('products.descriptionEnHint') }}</p>
        </el-form-item>

        <!-- 第一行：分类和价格 -->
        <el-row :gutter="20" class="form-row">
          <el-col :span="12">
            <el-form-item :label="t('products.category')" prop="category_id">
              <el-select v-model.number="productForm.category_id" :placeholder="t('products.selectCategory')">
                <el-option
                  v-for="opt in categoryOptions"
                  :key="opt.id"
                  :label="opt.name"
                  :value="opt.id"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item :label="t('products.price')" prop="price">
              <el-input-number
                v-model="productForm.price"
                :min="0"
                :precision="2"
                :step="0.01"
                :placeholder="t('products.placeholders.enterPrice')"
                style="width: 100%"
              >
                <template #prepend>฿</template>
              </el-input-number>
            </el-form-item>
          </el-col>
        </el-row>

        <!-- 第二行：折扣和库存 -->
        <el-row :gutter="20" class="form-row">
          <el-col :span="12">
            <el-form-item :label="t('products.discount.label')" prop="discount">
              <el-input-number
                v-model="productForm.discount"
                :min="0"
                :max="100"
                :placeholder="t('products.discount.placeholder')"
                style="width: 100%"
              >
                <template #append>%</template>
              </el-input-number>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item :label="t('products.stock')" prop="stock">
              <el-input-number
                v-model="productForm.stock"
                :min="0"
                :placeholder="t('products.placeholders.enterStock')"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <!-- 积分（购买所需） -->
        <el-row :gutter="20" class="form-row">
          <el-col :span="12">
            <el-form-item :label="t('products.points')" prop="points">
              <div class="product-points-field">
                <el-input-number
                  v-model="productForm.points"
                  :min="0"
                  :precision="0"
                  :step="1"
                  style="width: 100%"
                  :placeholder="t('products.placeholders.enterPoints')"
                />
                <p class="product-points-hint">{{ t('products.pointsHint') }}</p>
              </div>
            </el-form-item>
          </el-col>
          <!--
            上架状态（第 70 轮）。
            建商品时就能定"先下架（草稿）"—— 录资料、定价、备货都还没完，
            不想立刻被顾客看到。后端之前**静默丢弃**这个字段，
            现在 create 与 update 走同一套校验。
          -->
          <el-col :span="12">
            <el-form-item :label="t('products.shelfStatusLabel')" prop="status">
              <el-radio-group v-model="productForm.status">
                <el-radio value="active">{{ t('products.shelfStartActive') }}</el-radio>
                <el-radio value="inactive">{{ t('products.shelfStartInactive') }}</el-radio>
              </el-radio-group>
            </el-form-item>
          </el-col>
        </el-row>

        <el-form-item :label="t('products.image.productImage')">
          <el-upload
            class="image-uploader"
            action="/api/upload/product-image"
            :show-file-list="false"
            :on-success="handleImageSuccess"
            :on-error="handleImageError"
            :before-upload="beforeImageUpload"
            :on-progress="handleImageProgress"
            accept="image/*"
            name="image"
          >
            <img v-if="productForm.imagePreview" :src="productForm.imagePreview" class="image-preview" />
            <AppIcon name="plus" v-else class="image-uploader-icon"/>
          </el-upload>
          <div class="image-tips">{{ t('products.image.uploadTips') }}</div>
          <!-- 上传进度：2-5MB 的图在慢线上要好几秒，没有进度就像卡死了 -->
          <el-progress
            v-if="imageUploading"
            :percentage="imageProgress"
            :stroke-width="4"
            class="mt-2"
          />
          <div class="image-actions" v-if="productForm.imagePreview">
            <el-button size="small" @click="clearImage">{{ t('products.image.clearImage') }}</el-button>
          </div>
        </el-form-item>
        </el-form>
      </div>

      <template #footer>
        <span class="dialog-footer">
          <!-- 只读查看时只留"关闭"（不给误提交的入口） -->
          <template v-if="viewOnly">
            <el-button type="primary" @click="showProductDialog = false">{{ t('common.close') }}</el-button>
          </template>
          <template v-else>
            <el-button @click="showProductDialog = false">{{ t('common.cancel') }}</el-button>
            <el-button type="primary" :loading="saving" @click="saveProduct">
              {{ isEditing ? t('products.updateProduct') : t('products.addProduct') }}
            </el-button>
          </template>
        </span>
      </template>
    </el-dialog>

    <!-- 库存调整对话框 -->
    <el-dialog :title="t('products.stockAdjustment.title')" v-model="showStockAdjustDialog" width="400px">
      <el-form :model="stockForm" label-width="100px">
        <el-form-item :label="t('products.stockAdjustment.currentStock')">
          <span class="current-stock">{{ stockForm.currentStock }}</span>
        </el-form-item>
        <el-form-item :label="t('products.stockAdjustment.adjustType')">
          <el-radio-group v-model="stockForm.adjustType">
            <el-radio label="set">{{ t('products.stockAdjustment.setTo') }}</el-radio>
            <el-radio label="add">{{ t('products.stockAdjustment.increase') }}</el-radio>
            <el-radio label="subtract">{{ t('products.stockAdjustment.decrease') }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="t('products.stockAdjustment.quantity')">
          <el-input-number
            v-model="stockForm.quantity"
            :min="stockForm.adjustType === 'set' ? 0 : 1"
            :placeholder="t('products.placeholders.enterStock')"
          />
        </el-form-item>
        <el-form-item :label="t('products.stockAdjustment.preview')">
          <span class="stock-preview">{{ getStockPreview() }}</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <span class="dialog-footer">
          <el-button @click="showStockAdjustDialog = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" @click="adjustStock">{{ t('products.stockAdjustment.confirm') }}</el-button>
        </span>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import AppIcon from '../components/AppIcon.vue'
import { ref, reactive, computed, onMounted } from 'vue'
import { formatAmount } from '../../shared/money.js'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { productAPI } from '../api/products.js'
import { useAdminStore } from '../stores/admin.js'
import CsvImportDialog from '../components/CsvImportDialog.vue'
import { usePersistentFilters } from '../composables/usePersistentFilters.js'
import { useAutoSearch } from '../composables/useAutoSearch.js'

export default {
  name: 'Products',
  components: {
    // ⚠️ 这个文件用的是普通 <script>（不是 <script setup>）——
    // 导入的组件**必须**在这里注册，否则模板里会被当成未知元素，
    // ref 拿到的是 DOM 元素而不是组件实例（→ "open is not a function"）
    //
    // 第 74 轮：图标统一到 AppIcon（Heroicons），
    // 原来在这里注册的 Element Plus 图标全部去掉了。
    AppIcon,
    CsvImportDialog
  },
  setup() {
    const { t } = useI18n()
    const route = useRoute()
    const adminStore = useAdminStore()
    const isAdminOrAbove = computed(() => adminStore.isAdminOrAbove)

    // 默认图片（与门户端保持一致）
    const defaultImage = 'data:image/svg+xml,%3Csvg width="400" height="400" viewBox="0 0 400 400" fill="none" xmlns="http://www.w3.org/2000/svg"%3E%3Crect width="400" height="400" fill="%23F3F4F6"/%3E%3Cpath d="M120 140c0-8.284 6.716-15 15-15h130c8.284 0 15 6.716 15 15v120c0 8.284-6.716 15-15 15H135c-8.284 0-15-6.716-15-15V140z" fill="%23D1D5DB"/%3E%3Ccircle cx="160" cy="170" r="15" fill="%23909090"/%3E%3Cpath d="M120 230l40-50 40 25 60-70 80 95V140H120v90z" fill="%23909090"/%3E%3Ctext x="200" y="320" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" fill="%23666"%E6%97%A0%E5%9B%BE%E7%89%87%3C/text%3E%3C/svg%3E'

    // 响应式数据
    const loading = ref(false)
    const saving = ref(false)
    const showProductDialog = ref(false)
    const showStockAdjustDialog = ref(false)
    const isEditing = ref(false)
    const currentPage = ref(1)
    const pageSize = ref(20)
    const totalProducts = ref(0)
    const productFormRef = ref(null)

    // 搜索表单
    /**
     * 内容完整度汇总（第 62 轮）。
     *
     * 全量口径（不受分页/筛选影响）→ 单独一个接口，不混进列表响应
     * （列表每翻一页都多两次 COUNT 不划算）。
     */
    const contentSummary = ref(null)

    const loadContentSummary = async () => {
      try {
        const res = await productAPI.getContentSummary()
        if (res?.data?.success) {
          contentSummary.value = res.data.data
        }
      } catch (error) {
        // 汇总条挂了就挂了，不影响列表本身
        console.error('加载内容完整度汇总失败:', error)
      }
    }

    /**
     * 写操作之后刷新列表 **和** 内容完整度汇总（第 82 轮）。
     *
     * ## 为什么需要它
     *
     * 汇总条是**全量口径**（不受分页/筛选影响），单独一个接口。
     * 以前只有「批量补泰文名」和进页面时会重新拉它 —— 单条保存、删除、恢复、
     * CSV 导入之后**数字不动**：运营刚补完一个泰文描述，汇总条还写着
     * 「缺泰文描述 17」，他会以为没保存上（或者再补一遍）。
     *
     * ## 为什么不是所有 loadProducts() 都带上
     *
     * 汇总只数"**未删除**的商品缺什么内容"：不看库存、也不看在售状态。
     * 所以翻页 / 搜索 / 调库存**不影响**它，带上只是多一次请求；
     * 而"商品集合或内容真的变了"的写路径才走这里 ——
     * 单条保存 / 删除 / 恢复、批量操作（`action` 可以是 `delete` 软删）、
     * 批量补内容、CSV 导入。
     */
    const reloadAfterWrite = async () => {
      await loadProducts()
      await loadContentSummary()
    }

    /**
     * 点汇总条上的数字 → 切到那个筛选（再点一次取消）。
     *
     * 用 searchForm 走**持久化筛选**：运营离开再回来，筛选还在
     * （usePersistentFilters 负责存取）。
     */
    /**
     * 汇总里的四种"缺"（第 67 轮）：
     * 缺 = 连这一列都没有（NULL）或有这一列但是空的（''）。
     * 汇总接口给的是"缺"的总数（两者之和），这里按差值推：
     * 空串数 = 缺的总 − 没有值的数。
     */
    const noNameThCount = computed(() =>
      Math.max(0, (contentSummary.value?.missingNameTh || 0) - (contentSummary.value?.blankNameTh || 0)))
    const noDescriptionCount = computed(() =>
      Math.max(0, (contentSummary.value?.missingDescription || 0) - (contentSummary.value?.blankDescription || 0)))
    const blankNameThCount = computed(() => contentSummary.value?.blankNameTh || 0)
    const blankDescriptionCount = computed(() => contentSummary.value?.blankDescription || 0)

    /**
     * 第 99 轮：**计数为 0 的入口不显示**（除非它正是当前筛选）。
     *
     * 为什么：内容补齐之后，汇总条上会摆着 8 个"0"——
     * 「缺泰文名 0」「缺描述 0」「无泰文名 0」「泰文名为空串 0」……
     * 运营真正要看的是"**还差什么**"，摆一排 0 只会让人以为哪里坏了。
     *
     * 例外：它正是当前筛选时必须留着，否则运营**没法把筛选取消掉**。
     */
    const chipVisible = (key, count) =>
      Number(count) > 0 || searchForm.content === key

    /** 四个"缺"口径全为 0 → 内容已经完整 */
    const allContentComplete = computed(() => {
      const sum = contentSummary.value
      if (!sum || !Number(sum.total)) return false
      return ['missingNameTh', 'missingDescription', 'missingDescriptionTh', 'missingDescriptionEn']
        .every((k) => Number(sum[k] || 0) === 0)
    })

    const toggleContentFilter = (value) => {
      searchForm.content = searchForm.content === value ? '' : value
      currentPage.value = 1
      loadProducts()
    }

    const searchForm = usePersistentFilters('products', {

      name: '',
      category_id: '',
      stockStatus: '',
      listingStatus: '',
      content: ''   // 内容完整度筛选（第 60 轮）
    })

    // 产品表单
    const productForm = reactive({
      id: null,
      name: '',
      name_th: '', // 泰文名（第 54 轮）
      alias: '', // 产品别名
      description: '',
      description_th: '', // 泰文描述（第 79 轮）
      description_en: '', // 英文描述（第 79 轮）
      category_id: '',
      price: 0,
      discount: null,
      stock: 0,
      // 编辑时看到的库存原值 —— 提交时一起带上，后端按**增量**改库存，
      // 避免把"编辑期间并发下单扣掉的库存"又写回去（超卖）
      stock_prev: null,
      points: 0,
      image: '',
      imagePreview: '', // 用于预览显示
      // 上架状态（第 70 轮）：建商品时能直接定"先下架（草稿）"
      status: 'active'
    })

    // 库存调整表单
    const stockForm = reactive({
      productId: null,
      currentStock: 0,
      adjustType: 'set',
      quantity: 0
    })

    // 产品数据
    const products = ref([])

    // 表单验证规则
    const productRules = {
      name: [
        { required: true, message: t('products.validation.nameRequired'), trigger: 'blur' }
      ],
      category_id: [
        { required: true, message: t('products.validation.categoryRequired'), trigger: 'change' }
      ],
      price: [
        { required: true, message: t('products.validation.priceRequired'), trigger: 'blur' }
      ],
      stock: [
        { required: true, message: t('products.validation.stockRequired'), trigger: 'blur' }
      ]
    }

    const categoryOptions = ref([])

    const loadCategoryOptions = async () => {
      try {
        const res = await productAPI.getProductCategories()
        if (res.data?.success && Array.isArray(res.data.data)) {
          categoryOptions.value = res.data.data
        }
      } catch (e) {
        console.error('加载商品类别失败:', e)
      }
    }

    // 计算属性
    const filteredProducts = computed(() => {
      return products.value
    })

    // 方法
    const getCategoryLabel = (row) => {
      if (!row) return '-'
      const c = row.category
      if (c && typeof c === 'object' && c.name) return c.name
      return '-'
    }

    // 计算折扣价格
    const getDiscountPrice = (product) => {
      if (!product.discount || product.discount <= 0) {
        return product.price
      }
      const discountPrice = product.price * (1 - product.discount / 100)
      return formatAmount(discountPrice)
    }

    const formatDate = (date) => {
      if (!date) return '-'
      return new Date(date).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      })
    }

    /**
     * 列表里只显示**日期**（第 99 轮）。
     *
     * 原来显示到分钟，可这一列只有 96px 宽 → 实际渲染成 "2026/04/…"
     * （时间被截断，运营看到的日期是**残缺的**）。
     * 现在格子里放日期，完整时间挂 title（悬停可见）。
     */
    const formatDateShort = (date) => {
      if (!date) return '-'
      return new Date(date).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      })
    }

    const isDelisted = (row) => {
      if (!row) return false
      return !!(row.delisted || row.deleted_at || row.deletedAt)
    }

    const tableRowClassName = ({ row }) => {
      return isDelisted(row) ? 'product-row-delisted' : ''
    }

    // 操作列下拉菜单统一分发：窄列 + fixed 共存，避免宽操作列遮挡业务列
    /** 只读查看（详情）第 46 轮：之前只能"编辑"（改东西）才能看到商品详情 */
    const viewOnly = ref(false)

    const handleProductAction = (command, row) => {
      if (command === 'view') return viewProduct(row)
      if (command === 'edit') return editProduct(row)
      if (command === 'stock') return showStockDialog(row)
      if (command === 'delete') return deleteProduct(row)
      if (command === 'restore') return restoreProduct(row)
    }

    const showAddDialog = () => {
      isEditing.value = false
      viewOnly.value = false
      // 先清空表单数据
      resetProductForm()
      // 使用nextTick确保数据清空后再显示对话框
      setTimeout(() => {
        showProductDialog.value = true
      }, 10)
    }

    /**
     * 只读查看商品详情（第 46 轮）。
     *
     * 之前管理端**没有"查看"** —— 想看某个商品的详情，只能点「编辑」，
     * 而"编辑"意味着随时可能误改并提交。
     * 这里用**只读模式**打开同一个弹窗：字段全禁用、只留"关闭"。
     */
    const viewProduct = async (product) => {
      try {
        const res = await productAPI.getProduct(product.id)
        const detail = res.data?.data
        if (!detail) {
          ElMessage.error(t('products.messages.loadFailed'))
          return
        }
        isEditing.value = true
        viewOnly.value = true
        Object.assign(productForm, {
          ...detail,
          category_id: detail.category?.id ?? detail.category_id,
          points: detail.points != null ? Number(detail.points) : 0,
          stock_prev: detail.stock,
          imagePreview: detail.image || '',
          // 上架状态（第 70 轮）：只读查看时也要显示真实状态
          status: detail.status || 'active'
        })
        showProductDialog.value = true
      } catch (error) {
        console.error('查看商品详情失败:', error)
        ElMessage.error(t('products.messages.loadFailed'))
      }
    }

    const editProduct = (product) => {
      isEditing.value = true
      viewOnly.value = false
      Object.assign(productForm, {
        ...product,
        category_id: product.category?.id ?? product.category_id,
        // 多语言描述（第 79 轮）：库里可能是 null → 表单里统一用空串
        description_th: product.description_th || '',
        description_en: product.description_en || '',
        points: product.points != null ? Number(product.points) : 0,
        // 记住弹窗打开时的库存原值（提交时带上 → 后端按增量改，不覆盖并发扣减）
        stock_prev: product.stock,
        imagePreview: product.image || '', // 显示现有图片
        // 上架状态（第 70 轮）：预填当前状态（不预填的话，编辑一次就悄悄变成在售）
        status: product.status || 'active'
      })
      showProductDialog.value = true
    }

    const resetProductForm = () => {
      // 先重置表单验证状态
      if (productFormRef.value) {
        productFormRef.value.resetFields()
        productFormRef.value.clearValidate()
      }
      
      // 清理预览URL避免内存泄漏
      if (productForm.imagePreview && productForm.imagePreview.startsWith('blob:')) {
        URL.revokeObjectURL(productForm.imagePreview)
      }
      
      // 深度清空所有表单数据
      productForm.id = null
      productForm.name = ''
      productForm.name_th = '' // 泰文名（第 54 轮）
      productForm.alias = ''
      productForm.description = ''
      productForm.description_th = '' // 泰文描述（第 79 轮）
      productForm.description_en = '' // 英文描述（第 79 轮）
      productForm.category_id = categoryOptions.value[0]?.id ?? ''
      productForm.price = 0
      productForm.discount = null
      productForm.stock = 0
      productForm.stock_prev = null
      productForm.points = 0
      productForm.image = ''
      productForm.imagePreview = ''
      productForm.status = 'active' // 上架状态（第 70 轮）
      
      // 确保在下一个tick中再次清理验证状态
      setTimeout(() => {
        if (productFormRef.value) {
          productFormRef.value.clearValidate()
        }
      }, 50)
    }

    const saveProduct = async () => {
      if (!productFormRef.value || saving.value) return

      try {
        await productFormRef.value.validate()

        // 添加确认对话框
        const confirmMessage = isEditing.value
          ? t('products.messages.confirmUpdate')
          : t('products.messages.confirmAdd')

        await ElMessageBox.confirm(
          confirmMessage,
          t('common.confirm'),
          {
            confirmButtonText: t('common.confirm'),
            cancelButtonText: t('common.cancel'),
            type: 'warning'
          }
        )

        // 确认后禁用保存按钮，防止请求期间重复提交
        saving.value = true
        if (isEditing.value) {
          // 更新产品
          const response = await productAPI.updateProduct(productForm.id, productForm)
          if (response.data.success) {
            ElMessage.success(t('products.messages.updateSuccess'))
            reloadAfterWrite() // 列表 + 内容完整度汇总（第 82 轮）
          }
        } else {
          // 添加产品
          const response = await productAPI.createProduct(productForm)
          if (response.data.success) {
            ElMessage.success(t('products.messages.addSuccess'))
            reloadAfterWrite() // 列表 + 内容完整度汇总（第 82 轮）
          }
        }

        showProductDialog.value = false
        resetProductForm()
      } catch (error) {
        if (error === 'cancel') {
          return // 用户取消操作
        }
        console.error('保存产品失败:', error)
        ElMessage.error(t('products.messages.saveFailed') + ': ' + (error.response?.data?.message || error.message))
      } finally {
        saving.value = false
      }
    }

    const deleteProduct = async (product) => {
      try {
        await ElMessageBox.confirm(
          t('products.messages.confirmDelete'),
          t('common.confirm'),
          {
            confirmButtonText: t('common.confirm'),
            cancelButtonText: t('common.cancel'),
            type: 'warning'
          }
        )
        
        const response = await productAPI.deleteProduct(product.id)
        if (response.data.success) {
          ElMessage.success(t('products.messages.deleteSuccess'))
          reloadAfterWrite() // 软删会改变汇总的 total（第 82 轮）
        }
      } catch (error) {
        if (error === 'cancel') {
          return // 用户取消操作
        }
        if (error.response) {
          ElMessage.error(
            t('products.messages.deleteFailed') +
              ': ' +
              (error.response?.data?.message || error.message)
          )
        }
      }
    }

    const restoreProduct = async (product) => {
      try {
        await ElMessageBox.confirm(
          t('products.messages.confirmRestore'),
          t('common.confirm'),
          {
            confirmButtonText: t('common.confirm'),
            cancelButtonText: t('common.cancel'),
            type: 'success'
          }
        )
        const response = await productAPI.restoreProduct(product.id)
        if (response.data.success) {
          ElMessage.success(t('products.messages.restoreSuccess'))
          reloadAfterWrite() // 恢复会改变汇总的 total（第 82 轮）
        }
      } catch (error) {
        if (error === 'cancel') return
        ElMessage.error(
          t('products.messages.restoreFailed') +
            ': ' +
            (error.response?.data?.message || error.message)
        )
      }
    }

    const showStockDialog = (product) => {
      stockForm.productId = product.id
      stockForm.currentStock = product.stock
      stockForm.adjustType = 'set'
      stockForm.quantity = product.stock
      showStockAdjustDialog.value = true
    }

    const getStockPreview = () => {
      const current = stockForm.currentStock
      const quantity = stockForm.quantity || 0
      
      switch (stockForm.adjustType) {
      case 'set':
        return quantity
      case 'add':
        return current + quantity
      case 'subtract':
        return Math.max(0, current - quantity)
      default:
        return current
      }
    }

    const adjustStock = async () => {
      try {
        const response = await productAPI.adjustStock(stockForm.productId, {
          type: stockForm.adjustType,
          quantity: stockForm.quantity
        })
        
        if (response.data.success) {
          ElMessage.success(t('products.messages.stockAdjustSuccess'))
          showStockAdjustDialog.value = false
          loadProducts() // 重新加载产品列表
        }
      } catch (error) {
        console.error('库存调整失败:', error)
        ElMessage.error(t('products.messages.stockAdjustFailed') + ': ' + (error.response?.data?.message || error.message))
      }
    }

    const handleSearch = () => {
      // 手动搜索：记下「当前条件已搜过」并取消待执行的自动搜索 ——
      // 否则 300ms 后 useAutoSearch 会用同一组条件**再发一次**请求（第 86 轮修）
      autoSearch?.markSearched?.()
      currentPage.value = 1
      loadProducts()
    }

    // 筛选条件改动 → 自动搜索（debounce 300ms），省掉每次"打字后再点搜索"
    const autoSearch = useAutoSearch(searchForm, handleSearch)

    const resetSearch = () => {
      Object.assign(searchForm, {
        name: '',
        category_id: '',
        stockStatus: '',
        listingStatus: ''
      })
      currentPage.value = 1
      loadProducts()
      // 必须在**清空表单之后**再标记：快照要记新条件，否则去重失效
      autoSearch?.markSearched?.()
    }

    const handleSizeChange = (val) => {
      pageSize.value = val
      currentPage.value = 1
      loadProducts()
    }

    const handleCurrentChange = (val) => {
      currentPage.value = val
      loadProducts()
    }

    const handleImageSuccess = (response) => {
      imageUploading.value = false
      imageProgress.value = 100
      if (response.success) {
        // 使用服务器返回的图片URL
        productForm.image = response.data.url
        productForm.imagePreview = response.data.url
        // 服务端会自动压缩并生成缩略图 —— 告诉运营一声，
        // 否则"图怎么变糊了/怎么小了"会变成反复问的问题
        const orig = Number(response.data.originalSize || 0)
        const opt = Number(response.data.optimizedSize || 0)
        if (orig > 0 && opt > 0 && opt < orig) {
          ElMessage.success(
            t('products.image.uploadedCompressed', {
              before: (orig / 1024).toFixed(0),
              after: (opt / 1024).toFixed(0)
            })
          )
        } else {
          ElMessage.success(t('products.image.uploadSuccess'))
        }
      } else {
        ElMessage.error(response.message || t('products.image.uploadFailed'))
      }
    }

    const handleImageError = (error) => {
      imageUploading.value = false
      console.error('图片上传失败:', error)
      ElMessage.error(t('products.image.uploadFailed') + '，' + t('common.pleaseRetry'))
    }

    const clearImage = () => {
      productForm.image = ''
      productForm.imagePreview = ''
      ElMessage.info(t('products.image.clearSuccess'))
    }

    /** 表格引用（批量操作后要清空勾选） */
    const productTableRef = ref(null)
    /** 当前勾选的商品 id */
    const selectedProductIds = ref([])

    /**
     * 批量补内容（第 69 轮做泰文名；第 83 轮扩到四个字段）。
     *
     * 接口 `PATCH /products/bulk-content` 早就支持四个字段
     * （name_th / description / description_th / description_en），
     * 但这个弹窗以前**只填泰文名** → 补描述只能走 CSV 往返。
     */
    const bulkContentVisible = ref(false)
    const bulkContentRows = ref([])
    const bulkContentSaving = ref(false)

    /** 弹窗里能填的字段（与接口口径一致：留空 = 不动它） */
    const BULK_CONTENT_FIELDS = ['name_th', 'description', 'description_th', 'description_en']

    const openBulkContent = () => {
      // 只带选中的行，已经填过的预填原值（运营能看见、改）
      const rows = filteredProducts.value.filter(p => selectedProductIds.value.includes(p.id))
      bulkContentRows.value = rows.map(p => ({
        id: p.id,
        name: p.name,
        name_th: p.name_th || '',
        description: p.description || '',
        description_th: p.description_th || '',
        description_en: p.description_en || ''
      }))
      bulkContentVisible.value = true
    }

    const saveBulkContent = async () => {
      /**
       * 只发**真正填了值**的字段：接口的口径是"留空 = 不动它"，
       * 所以清空一个预填的框**不会**把库里的值清掉（与第 69 轮一致）。
       */
      const items = bulkContentRows.value
        .map(r => {
          const filled = {}
          for (const field of BULK_CONTENT_FIELDS) {
            const value = String(r[field] || '').trim()
            if (value) filled[field] = value
          }
          return { id: r.id, ...filled }
        })
        .filter(item => Object.keys(item).length > 1)
      if (!items.length) {
        ElMessage.warning(t('products.bulkFillContentEmpty'))
        return
      }
      bulkContentSaving.value = true
      try {
        const res = await productAPI.bulkContent(items)
        const data = res?.data?.data
        const updated = data?.updated?.length || 0
        const failed = data?.failed?.length || 0
        if (failed) {
          ElMessage.warning(t('products.bulkFillContentPartial', { updated, failed }))
        } else {
          ElMessage.success(t('products.bulkFillContentDone', { count: updated }))
        }
        bulkContentVisible.value = false
        await reloadAfterWrite()
      } catch (e) {
        ElMessage.error(e?.response?.data?.message || t('common.error'))
      } finally {
        bulkContentSaving.value = false
      }
    }
    /** 批量操作进行中 */
    const bulkActing = ref(false)

    const onSelectionChange = (rows) => {
      selectedProductIds.value = rows.map(r => r.id)
    }

    /**
     * 批量上下架 / 批量删除。
     *
     * ⚠️ 第 82 轮：这里必须刷汇总 —— 这个函数的 `action` 不只是上下架，
     * `bulkDelete` 确认之后调的就是 `bulkUpdate('delete')`（软删）。
     * 软删会改变汇总的 `total` 和每一个"缺 X"的计数
     * （汇总只数未删除的商品），所以不能只刷列表。
     */
    const bulkUpdate = async (action) => {
      const ids = [...selectedProductIds.value]
      if (!ids.length || bulkActing.value) return
      bulkActing.value = true
      try {
        const res = await productAPI.bulkUpdate(ids, action)
        if (res?.data?.success) {
          ElMessage.success(res.data.message || t('common.success'))
          await reloadAfterWrite()
        } else {
          ElMessage.error(res?.data?.message || t('common.error'))
        }
      } catch (e) {
        ElMessage.error(e?.response?.data?.message || t('common.error'))
      } finally {
        bulkActing.value = false
        productTableRef.value?.clearSelection?.()
        selectedProductIds.value = []
      }
    }

    /** 批量删除（软删） */
    const bulkDelete = async () => {
      const ids = [...selectedProductIds.value]
      if (!ids.length || bulkActing.value) return
      try {
        await ElMessageBox.confirm(
          t('products.bulkDeleteConfirm', { count: ids.length }),
          t('common.confirm'),
          { type: 'warning' }
        )
      } catch {
        return
      }
      await bulkUpdate('delete')
    }

    /* ---------------- CSV 批量导入 / 导出 ---------------- */

    /** CSV 导入对话框 */
    const csvImportRef = ref(null)

    /** 预览表里"可导入行"显示的列（与后端 CSV 列一致） */
    const productCsvColumns = [
      { key: 'name', label: t('products.name'), minWidth: 140 },
      { key: 'category_name', label: t('products.category'), width: 120 },
      { key: 'price', label: t('products.price'), width: 100 },
      { key: 'stock', label: t('products.stock'), width: 90 }
    ]
    const openCsvImport = () => {
      csvImportRef.value?.open()
    }

    /**
     * 导出 CSV（**按当前筛选条件**，第 63 轮）。
     *
     * 用 blob 下载（服务端返回的是文件不是 JSON）——
     * 导出后可以在 Excel 里改，再从「导入 CSV」导回来（带 id 的行 = 更新）。
     *
     * 为什么要带筛选：之前导出**永远给全部商品**，
     * 于是"点汇总条上的「缺泰文名 17」→ 导出待补清单 → 在 Excel 里补 → 导回"
     * 这条闭环走不通（导出的是全部，运营得自己删行）。
     * 现在导出与列表**同一套口径**。
     */
    const exportCsv = async () => {
      try {
        const res = await productAPI.exportCsv({
          name: searchForm.name || undefined,
          category_id: searchForm.category_id || undefined,
          stockStatus: searchForm.stockStatus || undefined,
          listingStatus: searchForm.listingStatus || undefined,
          content: searchForm.content || undefined
        })
        const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `products-${new Date().toISOString().slice(0, 10)}.csv`
        a.click()
        URL.revokeObjectURL(url)
      } catch (e) {
        ElMessage.error(e?.response?.data?.message || t('common.error'))
      }
    }

    /** 正在切换上架状态的商品（避免连点） */
    const statusToggling = ref(new Set())

    /**
     * 上/下架。
     *
     * 之前管理端能看到上架状态，却**没有任何地方能改** —— 后端 update 不认 status，
     * 也没有单独的上下架接口。运营想临时下架一个商品只能删库/改数据库。
     */
    const toggleShelf = async (row, nextActive) => {
      if (statusToggling.value.has(row.id)) return
      statusToggling.value.add(row.id)
      const prev = row.status
      try {
        await productAPI.updateProduct(row.id, { status: nextActive ? 'active' : 'inactive' })
        row.status = nextActive ? 'active' : 'inactive'
        ElMessage.success(nextActive ? t('products.shelfOn') : t('products.saleInactive'))
      } catch (e) {
        row.status = prev // 失败回滚显示
        ElMessage.error((e?.response?.data?.message) || t('common.error'))
      } finally {
        statusToggling.value.delete(row.id)
      }
    }

    /** 上传中 + 进度（0-100） */
    const imageUploading = ref(false)
    const imageProgress = ref(0)

    const handleImageProgress = (evt) => {
      imageProgress.value = evt?.percent ?? 0
    }

    const beforeImageUpload = (file) => {
      const isJPGOrPNG = file.type === 'image/jpeg' || file.type === 'image/png'
      // 上限与服务端一致（5MB）—— 之前前端限 2MB，比服务端严，
      // 运营传 3MB 的图被挡在门外还不知为什么
      const isLt5M = file.size / 1024 / 1024 < 5

      if (!isJPGOrPNG) {
        ElMessage.error(t('products.image.onlyImageAllowed'))
        return false
      }
      if (!isLt5M) {
        ElMessage.error(t('products.image.imageTooLarge'))
        return false
      }
      imageUploading.value = true
      imageProgress.value = 0
      return true
    }

    // 请求序号：连续触发时仅最新一次响应生效，避免过期响应覆盖列表
    let loadSeq = 0

    // 加载产品数据
    const loadProducts = async () => {
      const seq = ++loadSeq
      try {
        loading.value = true
        // 筛选/翻页时先清空旧行（第 86 轮 · M6）：
        // 旧行留着 → 运营以为那是新筛选的结果，据此改状态/删除 → **改错行**
        products.value = []
        totalProducts.value = 0
        const params = {
          page: currentPage.value,
          pageSize: pageSize.value,
          name: searchForm.name,
          category_id: searchForm.category_id || undefined,
          stockStatus: searchForm.stockStatus,
          listingStatus: searchForm.listingStatus || undefined,
          content: searchForm.content || undefined
        }

        const response = await productAPI.getProducts(params)
        if (seq !== loadSeq) return // 已有更新的请求在途，丢弃过期响应
        if (response.data.success) {
          products.value = response.data.data.products
          totalProducts.value = response.data.data.total

          // 删除/操作后当前页可能超出新的总页数，自动回退到最后一页再加载
          const totalPages = Math.ceil(totalProducts.value / pageSize.value)
          if (totalPages > 0 && currentPage.value > totalPages) {
            currentPage.value = totalPages
            await loadProducts()
            return
          }
        }
      } catch (error) {
        if (seq !== loadSeq) return
        console.error('加载产品数据失败:', error)
        ElMessage.error(t('products.messages.loadFailed') + ': ' + (error.response?.data?.message || error.message))
      } finally {
        if (seq === loadSeq) loading.value = false
      }
    }

    // ⚠️ 第 86 轮删掉了这里原先的一套**本地 500ms watch 防抖**：
    //    页面同时还挂着 useAutoSearch（300ms），输入一次会**发两次请求**。
    //    第二次加载会让列表重渲染，刚打开的行内操作下拉被关掉（E2E CI-3 就是这么挂的）。
    //    现在只保留 useAutoSearch 一条通道。

    onMounted(async () => {
      /**
       * 深链：面板上的"低库存 / 缺货"卡片点进来时带着 ?stockStatus=low|out，
       * 这里把它还原成筛选框的选中项 —— 落地即筛好，不用再手动点一遍下拉框。
       *
       * 只认合法值（normal/low/out），别的（比如手敲的乱码）直接忽略，
       * 免得拼出一个查不到东西的筛选条件。
       */
      const qs = route.query.stockStatus
      const value = String(Array.isArray(qs) ? qs[0] : qs || '')
      if (['normal', 'low', 'out'].includes(value)) {
        searchForm.stockStatus = value
      }
      await loadCategoryOptions()
      await loadProducts()
      // 内容完整度汇总（第 62 轮）：与列表并行拉，不阻塞首屏表格
      loadContentSummary()
    })

    return {
      // 国际化
      t,
      // 数据
      defaultImage,
      loading,
      saving,
      showProductDialog,
      showStockAdjustDialog,
      isEditing,
      currentPage,
      pageSize,
      totalProducts,
      productFormRef,
      searchForm,
      productForm,
      stockForm,
      productRules,
      categoryOptions,
      filteredProducts,
      contentSummary,        // 内容完整度汇总（第 62 轮）
      reloadAfterWrite,      // 写操作后刷列表 + 汇总（第 82 轮）
      /**
       * 第 82 轮补：第 67 轮的四个"缺"明细计数**从来没从 setup() 返回**，
       * 模板里 t('products.contentDetail.*', { count }) 拿到的是 undefined
       * → 四个明细链接只渲染出「无泰文名」这类文字、**没有数字**。
       * 第 67 轮"把缺拆成无值 / 空串"在界面上因此一直没生效（只有筛选能用）。
       */
      noNameThCount,
      chipVisible,           // 第 99 轮：计数为 0 的入口不显示
      allContentComplete,    // 第 99 轮：全齐时给一个正向结论
      blankNameThCount,
      noDescriptionCount,
      blankDescriptionCount,
      /**
       * 第 82 轮补（第二个同类 bug）：「查看详情」模式的开关 `viewOnly`。
       *
       * 它在 setup() 里是 `ref(false)`、点「查看详情」时置 true，
       * 模板里三处用到：弹窗标题、`:disabled="viewOnly"`（只读）、
       * `v-if="viewOnly"`（只留「关闭」按钮）—— 却**从来没 return**，
       * 于是模板里恒为 undefined（假）：
       *   · 标题永远不是「查看详情」
       *   · 表单**没有**被禁用（只读失效）
       *   · 「保存」按钮**仍然在**（只读页底部本该只有「关闭」）
       * → 运营点「查看详情」看到的是一个可编辑、可保存的弹窗，**可能误改商品**。
       */
      isAdminOrAbove,
      viewOnly,
      
      // 方法
      getCategoryLabel,
      toggleContentFilter,   // 点汇总条上的数字 → 切筛选（第 62 轮）
      getDiscountPrice,
      formatDate,
      formatDateShort,       // 第 99 轮：列表格子只显示日期（完整时间挂 title）
      isDelisted,
      tableRowClassName,
      handleProductAction,
      showAddDialog,
      editProduct,
      resetProductForm,
      saveProduct,
      deleteProduct,
      restoreProduct,
      showStockDialog,
      getStockPreview,
      adjustStock,
      handleSearch,
      resetSearch,
      handleSizeChange,
      handleCurrentChange,
      handleImageSuccess,
      handleImageError,
      clearImage,
      beforeImageUpload,
      handleImageProgress,
      imageUploading,
      imageProgress,
      // 上/下架开关 + 批量操作
      statusToggling,
      toggleShelf,
      selectedProductIds,
      onSelectionChange,
      bulkActing,
      bulkUpdate,
      bulkDelete,
      // 批量补泰文名（第 69 轮）
      // ⚠️ 这个文件是**普通 <script> + setup()**（不是 <script setup>），
      // 模板只能看到 return 里暴露的东西 —— 漏一个，模板里那个变量就是 undefined
      // （v-model 绑不上 → 对话框永远不打开）。
      bulkContentVisible,
      bulkContentRows,
      bulkContentSaving,
      openBulkContent,
      saveBulkContent,
      productTableRef,
      loadProducts,
      loadCategoryOptions,
      // CSV 批量导入 / 导出
      csvImportRef,
      openCsvImport,
      exportCsv,
      productCsvColumns
    }
  }
}
</script>

<style scoped>
.products {
  padding: 0;
}

.filter-section {
  margin-bottom: 20px;
}

.search-form {
  padding: 8px 0;
}

.table-section {
  margin-bottom: 20px;
}

.table-wrapper {
  overflow-x: auto;
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
  color: #303133;
}

.table-info {
  font-size: 14px;
  color: #909399;
  font-weight: normal;
}

.shelf-status-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.shelf-status-second {
  margin-left: 0;
}

:deep(.product-row-delisted) {
  --el-table-tr-bg-color: #f4f6f9;
}

:deep(.product-row-delisted td) {
  background: #f4f6f9 !important;
}

.product-table.el-table {
  width: 100%;
}

.product-table.el-table td {
  padding: 12px 8px;
}

.product-table.el-table th {
  padding: 12px 8px;
  background-color: #fafafa;
}

.product-image {
  width: 60px;
  height: 60px;
  border-radius: 4px;
}

.no-image {
  width: 60px;
  height: 60px;
  background: #f5f7fa;
  border-radius: 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: #999;
  border: 1px solid #ebeef5;
}

.no-image-text {
  font-size: 10px;
  margin-top: 2px;
}

.image-loading {
  width: 60px;
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f5f7fa;
  border-radius: 4px;
}

.image-error {
  width: 60px;
  height: 60px;
  background: #fef0f0;
  border: 1px solid #fde2e2;
  border-radius: 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #f56c6c;
}

.error-text {
  font-size: 10px;
  margin-top: 2px;
}

/**
 * 内容完整度汇总条（第 62 轮）。
 *
 * 为什么从"每行两个标签"挪到这里：生产上几乎每行都缺 → 逐行重复就成了噪音。
 * 现在第一眼看到"还差多少"，点那个数字就把列表筛成只剩要补的。
 */
.content-summary-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 14px;
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 8px;
}

.content-summary-bar__total {
  font-size: 13px;
  color: #606266;
}

.content-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  font-size: 13px;
  color: #606266;
  background: #f4f4f5;
  border: 1px solid transparent;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.content-chip:hover {
  color: #409eff;
  border-color: #c6e2ff;
}

.content-chip.is-active {
  color: #fff;
  background: #409eff;
}

.content-summary-bar__detail {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-left: 4px;
  padding-left: 12px;
  border-left: 1px solid #ebeef5;
  font-size: 12px;
  color: #909399;
}

.content-detail-link {
  background: none;
  border: none;
  /* 高度下限 24px：与 admin-desktop-layout 的 AD-4 门禁一致 */
  min-height: 24px;
  padding: 2px 0;
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  color: #909399;
  cursor: pointer;
  text-decoration: underline;
  text-decoration-style: dotted;
}

.content-detail-link:hover {
  color: #409eff;
}

.content-detail-link.is-active {
  color: #409eff;
  font-weight: 600;
}

.content-chip__count {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.content-chip.is-active .content-chip__count {
  color: #fff;
}

.product-name-container {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.product-name {
  font-weight: 500;
  color: #303133;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 280px;
}

.product-name-th {
  font-size: 12px;
  color: #909399;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 280px;
}

.price {
  font-weight: 600;
  color: #E6A23C;
  white-space: nowrap;
}

.stock-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.stock-info-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.stock-number {
  font-weight: 500;
  min-width: 30px;
}

.content-chip.is-complete {
  background: #f0f9eb;
  border-color: #e1f3d8;
  color: #529b2e;
  cursor: default;
}

.create-time {
  white-space: nowrap;
  font-size: 13px;
  color: #606266;
}

.stock-normal {
  color: #67C23A;
  font-weight: 500;
}

.stock-low {
  color: #E6A23C;
  font-weight: 500;
}

.stock-out {
  color: #F56C6C;
  font-weight: 500;
}

.stock-tag {
  font-size: 10px;
}

.pagination-section {
  padding: 20px;
  text-align: center;
  border-top: 1px solid #EBEEF5;
}

.image-uploader {
  border: 1px dashed #d9d9d9;
  border-radius: 6px;
  cursor: pointer;
  position: relative;
  overflow: hidden;
  width: 120px;
  height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.image-uploader:hover {
  border-color: #409EFF;
}

.image-uploader-icon {
  font-size: 28px;
  color: #8c939d;
}

.image-preview {
  width: 120px;
  height: 120px;
  object-fit: cover;
}

.image-tips {
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
}

.image-actions {
  margin-top: 8px;
  text-align: center;
}

.current-stock {
  font-size: 16px;
  font-weight: 500;
  color: #303133;
}

.stock-preview {
  font-size: 16px;
  font-weight: 500;
  color: #409EFF;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

/* 价格显示样式 */
.price-container {
  text-align: right;
}

.price-with-discount {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.discount-price {
  font-size: 14px;
  font-weight: 600;
  color: #F56C6C;
}

.original-price {
  font-size: 12px;
  color: #909399;
  text-decoration: line-through;
}

.discount-tag {
  font-size: 10px;
  height: 18px;
  line-height: 16px;
  padding: 0 4px;
}

.price-normal .price {
  font-size: 14px;
  font-weight: 500;
  color: #303133;
}

/* 产品对话框样式优化 */
.product-dialog .el-dialog {
  margin: 0 auto;
}

.product-dialog .el-dialog__body {
  padding: 24px;
}

.dialog-content {
  /* 移除滚动条，让内容自然显示 */
}

/* 表单项间距优化 */
.product-dialog .el-form-item {
  margin-bottom: 20px;
}

.product-dialog .el-form-item:last-child {
  margin-bottom: 0;
}

/* 表单行间距 */
.product-dialog .form-row {
  margin-bottom: 20px;
}

.product-dialog .form-row:last-of-type {
  margin-bottom: 20px;
}

/* 列内间距 */
.product-dialog .el-col {
  padding-bottom: 0;
}

/* 行内表单项间距调整 */
.product-dialog .form-row .el-form-item {
  margin-bottom: 0;
}

/* 图片上传区域优化 */
.product-dialog .image-uploader {
  width: 150px;
  height: 150px;
}

.product-dialog .image-preview {
  width: 150px;
  height: 150px;
}

/* 输入框宽度优化 */
.product-dialog .el-input {
  width: 100%;
}

.product-dialog .el-select {
  width: 100%;
}

.product-dialog .el-textarea {
  width: 100%;
}

/* 数字输入框特殊处理 - 确保完整显示 */
.product-dialog .el-input-number {
  width: 100%;
}

.product-dialog .el-input-number .el-input__inner {
  text-align: left;
}

.product-dialog .el-input-number .el-input-group__append {
  padding: 0 8px;
}

/* 按钮区域优化 */
.product-dialog .el-dialog__footer {
  padding: 20px 24px;
  border-top: 1px solid #ebeef5;
  background: #fafbfc;
}

/* 操作按钮样式 */
.action-buttons {
  display: flex;
  gap: 8px;
  justify-content: center;
  align-items: center;
  white-space: nowrap;
}

.action-buttons .el-button {
  margin: 0 !important;
  min-width: 60px;
  flex-shrink: 0;
}

/* 响应式优化 */
@media (max-width: 1400px) {
  .action-buttons {
    flex-direction: column;
    gap: 4px;
  }
  
  .action-buttons .el-button {
    width: 100%;
    min-width: auto;
  }
}

.product-points-field {
  width: 100%;
}

.product-points-hint {
  margin: 10px 0 0 0;
  padding: 0;
  font-size: 12px;
  color: #909399;
  line-height: 1.45;
}

/* 手机端表单单列：el-col 的半宽布局会把价格/库存输入挤出可点击区域。 */
@media (max-width: 768px) {
  .product-dialog .form-row > .el-col {
    width: 100% !important;
    max-width: none !important;
    flex: none !important;
  }
  .product-dialog .el-radio-group {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
  }
}
</style>