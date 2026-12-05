import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiEnvelopeResponse } from '@api/common/decorators/api-envelope-response.decorator';
import { Public } from '@api/common/decorators/public.decorator';
import { CategoriesService } from '../services/categories.service';
import { CategoryResponseDto } from '../dto/category-response.dto';

/**
 * The public category API is one route: the whole active tree. Roots, children, breadcrumbs,
 * lookups by slug or path and name search are all answered from that tree (in the server for the
 * pages, in the browser for suggestions), so there is no second request for any of them.
 */
@ApiTags('CATEGORIES')
@Public()
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=300, stale-while-revalidate=600')
  @ApiOperation({
    summary: 'Get public categories',
    description:
      'Retrieve the active category hierarchy with nested children and navigation metadata.',
  })
  @ApiEnvelopeResponse(CategoryResponseDto, { isArray: true })
  async getCategories(): Promise<CategoryResponseDto[]> {
    return this.categoriesService.getTree(false, false);
  }
}
