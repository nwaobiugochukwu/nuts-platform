import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { Message } from '@api/common/decorators/message.decorator';
import { Public } from '@api/common/decorators/public.decorator';
import { ApiResponseDto } from '@api/common/dto/api-response.dto';
import { SearchService } from '../services/search.service';
import { QuerySearchDto } from '../dto/query-search.dto';
import { SearchProductHitDto } from '../dto/search-product-hit.dto';
import { SearchResponseDto, SearchResultDto } from '../dto/search-result.dto';

@ApiExtraModels(SearchResultDto, SearchProductHitDto, ApiResponseDto)
@ApiTags('SEARCH')
@Public()
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get('autocomplete')
  @Message('Autocomplete suggestions retrieved successfully')
  @ApiOperation({
    summary: 'Autocomplete suggestions for marketplace search',
    description: 'Get autocomplete suggestions for the marketplace search bar.',
  })
  @ApiBadRequestResponse({
    description: 'Invalid query parameters',
  })
  @ApiResponse({
    status: 200,
    type: ApiResponseDto,
  })
  async autocomplete(
    @Query() query: QuerySearchDto,
  ): Promise<SearchResponseDto> {
    const limit = query.limit ?? 10;

    const results = await this.searchService.autocomplete(
      query.query ?? '',
      query.types,
      limit,
    );

    return {
      results: results ?? [],
      pagination: {
        totalItems: results?.length ?? 0,
        page: 1,
        limit,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    };
  }
}
